import { z } from "zod";

import {
  normalizeUserTagName,
  resolveUserTags,
  tagNameSchema,
} from "#/server/tags/user-tag.ts";
import type { UserTagSummary } from "#/server/tags/user-tag.ts";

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

function tagNotFound(unknownTags: string[]) {
  return new ToolError(
    "tag_not_found",
    "The user's catalog has no tags with the IDs or names in unknownTags. They may have been renamed or deleted. Use list_tags to see the current ones.",
    { unknownTags }
  );
}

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
    throw tagNotFound(unknownTags);
  }

  return [
    ...new Map([...resolved.values()].map((tag) => [tag.id, tag])).values(),
  ];
}

/**
 * Distinct tags in one batch. Activity loads their names for every change on
 * the page. The same limit bounds how many new tags a request can create.
 */
export const batchTagLimit = 100;

/**
 * Find each referenced tag or, with `createMissing`, plan a new one for its
 * name. Only the write creates them. Refuses all references if one is wrong.
 */
export async function findOrPlanTags(
  references: string[],
  { userId }: AgentConnection,
  createMissing: boolean
) {
  const requested = [...new Set(references)];
  const resolved = await resolveUserTags(userId, requested);
  const tags = new Map<string, UserTagSummary>(resolved);

  const revisions = new Map(
    [...resolved.values()].map(({ id, revision }) => [id, revision])
  );

  const missing = requested.filter((reference) => !tags.has(reference));

  // An ID that matches nothing is a mistake or a deleted tag, not a new name.
  const unknownTags = createMissing
    ? missing.filter((reference) => z.guid().safeParse(reference).success)
    : missing;

  if (unknownTags.length) {
    throw tagNotFound(unknownTags);
  }

  const newTags = new Map<string, UserTagSummary>();

  for (const reference of missing) {
    const name = tagNameSchema.safeParse(reference);

    if (!name.success) {
      throw new ToolError("invalid_input", z.prettifyError(name.error), {
        unknownTags: [reference],
      });
    }

    const key = normalizeUserTagName(name.data);

    const tag = newTags.get(key) ?? {
      id: crypto.randomUUID(),
      name: name.data,
    };

    newTags.set(key, tag);
    tags.set(reference, tag);
  }

  if (newTags.size > batchTagLimit) {
    throw new ToolError(
      "invalid_input",
      `Create at most ${batchTagLimit} tags per call. This request needs ${newTags.size} new ones.`
    );
  }

  // Revisions are keyed by ID, so alternate spellings count once.
  if (revisions.size + newTags.size > batchTagLimit) {
    throw new ToolError(
      "invalid_input",
      `Use at most ${batchTagLimit} distinct tags per batch, including existing tags.`
    );
  }

  return { tags, revisions, newTags: [...newTags.values()] };
}
