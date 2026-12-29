import { z } from "zod";

import { searchStars, starSortSchema } from "#/server/stars/search.ts";
import type { StarSort } from "#/server/stars/search.ts";

import { agentAccess } from "../access.ts";
import { readCursor, verifyCursor, writeCursor } from "../cursor.ts";
import { agentFiltersSchema, toFilterSelection } from "../filters.ts";
import {
  describeRepository,
  repositorySchema,
  responseModeSchema,
} from "../repositories.ts";
import { defineTool } from "./define-tool.ts";

/** Rows for one repository on a page, its tags and their names. */
const rowsPerResult = 5;

/** How often one page may read the library to find and count its matches. */
function passesOf({
  filters,
  sort,
  cursor,
}: {
  filters: z.output<typeof agentFiltersSchema>;
  sort: StarSort;
  cursor?: string;
}) {
  if (filters.tags || filters.untagged) {
    return 3;
  }

  // Rare matches take a whole pass to find. So can a creation date, because
  // unknown dates keep SQLite from starting at the cursor.
  const finding =
    Object.keys(filters).length > 0 || (cursor && sort.startsWith("created"));

  return (finding ? 1 : 0) + (cursor ? 0 : 1);
}

export const searchStarsTool = defineTool({
  name: "search_stars",
  title: "Search starred repositories",
  description:
    "Search, filter and sort the user's starred repositories. Reads the user's last manual sync and never contacts GitHub.",
  annotations: { readOnlyHint: true },
  input: z.strictObject({
    filters: agentFiltersSchema.default({}),
    sort: starSortSchema.default("starred"),
    limit: z.int().min(1).max(100).default(25),
    mode: responseModeSchema.default("compact"),
    cursor: z
      .string()
      .optional()
      .describe(
        "nextCursor of the previous page. Repeat the same filters and sort. limit and mode can change. Stops working when the user syncs or, with tags or untagged, when tag changes alter the matches. To tag all matches, send the same filters to assign_tags instead of reading pages. Otherwise read every page before changing tags, or search again without a cursor afterwards."
      ),
  }),
  output: z.object({
    repositories: z.array(repositorySchema),
    total: z.int().describe("Matches on all pages"),
    hasMore: z.boolean(),
    nextCursor: z
      .string()
      .nullable()
      .describe("Send as cursor for the next page. Null on the last one."),
  }),
  cost: ({ limit, ...page }) => ({
    passes: passesOf(page),
    rows: limit * rowsPerResult,
  }),
  run: async ({ filters, sort, limit, mode, cursor }, connection) => {
    const access = agentAccess(connection);
    const selection = await toFilterSelection(filters, connection);
    const previous = cursor === undefined ? undefined : readCursor(cursor);

    const { items, total, next, syncedAt, matches } = await searchStars(
      access,
      selection,
      { sort, limit, after: previous?.position }
    );

    const search = { connection, access, selection, sort, syncedAt, matches };

    // After reading, because only the page tells which sync it came from.
    if (previous) {
      await verifyCursor(previous, search);
    }

    return {
      repositories: items.map((item) =>
        describeRepository(item, mode, connection)
      ),
      total,
      hasMore: next !== undefined,
      nextCursor: next ? await writeCursor(next, search) : null,
    };
  },
});
