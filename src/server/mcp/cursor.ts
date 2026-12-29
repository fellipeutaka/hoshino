import { z } from "zod";

import type { LibraryAccess } from "#/server/stars/library.ts";
import type { SearchPosition, StarSort } from "#/server/stars/search.ts";
import type { FilterSelection } from "#/server/stars/selection.ts";

import type { AgentConnection } from "./access.ts";
import { ToolError } from "./tools/tool-error.ts";

/** Everything that decides which repositories a search returns and in what order. */
interface Search {
  connection: AgentConnection;
  access: LibraryAccess;
  selection: FilterSelection;
  sort: StarSort;
  /** The sync whose snapshot was read, or null when none is recorded. */
  syncedAt: Date | null;
  /** GitHub IDs of all matches when tags select them, because tags can change. */
  matches: number[] | null;
}

interface Cursor {
  position: SearchPosition;
  digest: string;
}

const payloadSchema = z.tuple([
  z.int().nonnegative(),
  z.int().nullable(),
  z.int().positive(),
  z.string(),
]);

// One message for every cause, so it never tells what changed.
function invalidCursor() {
  return new ToolError(
    "invalid_cursor",
    "This cursor does not continue this search. It works only for the connection, permissions, filters and sort that returned it, until the user syncs again or tag changes alter the matches of a tag filter. Search again without a cursor."
  );
}

/**
 * Tie a position to its search. This is not a signature and needs no secret:
 * a cursor grants nothing, because every page applies the current access.
 */
async function digestOf(
  { total, value, githubRepoId }: SearchPosition,
  { connection, access, selection, sort, syncedAt, matches }: Search
) {
  const criteria = Object.entries(selection)
    .filter(([, selected]) => selected !== undefined)
    // The order in which an agent lists values is irrelevant.
    .map(([name, selected]) => [
      name,
      Array.isArray(selected) ? selected.toSorted() : selected,
    ]);

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify([
        connection.connectionId,
        access.visibility,
        criteria,
        sort,
        syncedAt?.getTime() ?? null,
        matches?.toSorted((a, b) => a - b) ?? null,
        total,
        value,
        githubRepoId,
      ])
    )
  );

  return Buffer.from(digest).toString("base64url");
}

export async function writeCursor(position: SearchPosition, search: Search) {
  const { total, value, githubRepoId } = position;

  const payload = [
    total,
    value,
    githubRepoId,
    await digestOf(position, search),
  ];

  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

/** Read a cursor. Check it with `verifyCursor` before returning its page. */
export function readCursor(cursor: string): Cursor {
  try {
    const [total, value, githubRepoId, digest] = payloadSchema.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString())
    );

    return { position: { total, value, githubRepoId }, digest };
  } catch {
    throw invalidCursor();
  }
}

/** Refuse a cursor from any other search, including an outdated one. */
export async function verifyCursor(cursor: Cursor, search: Search) {
  if (cursor.digest !== (await digestOf(cursor.position, search))) {
    throw invalidCursor();
  }
}
