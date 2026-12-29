import { z } from "zod";

import { resolveUserTags } from "#/server/tags/user-tag.ts";

import type { AgentConnection } from "./access.ts";
import { ToolError } from "./tools/tool-error.ts";

/** A tag as agents see it, without anything about its assignments. */
export const tagSchema = z.object({ id: z.string(), name: z.string() });

/** One tag by ID or by name. Resolve it with `findTags`. */
export const tagReferenceSchema = z
  .string()
  .trim()
  .min(1)
  .describe("Tag ID or name, ignoring case");

/**
 * Find each referenced tag once in the catalog of the connection's owner, or
 * refuse all of them. Check `tags:read` first, because the error tells which
 * tags exist.
 */
export async function findTags(
  references: string[],
  { userId }: AgentConnection
) {
  const resolved = await resolveUserTags(userId, references);

  const unknownTags = [...new Set(references)].filter(
    (tag) => !resolved.has(tag)
  );

  if (unknownTags.length) {
    throw new ToolError(
      "tag_not_found",
      "The user's catalog has no tags with the IDs or names in unknownTags. They may have been renamed or deleted. Use list_tags to see the current ones.",
      { unknownTags }
    );
  }

  return [
    ...new Map([...resolved.values()].map((tag) => [tag.id, tag])).values(),
  ];
}
