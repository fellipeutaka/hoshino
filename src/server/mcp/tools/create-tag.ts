import { z } from "zod";

import {
  findUserTag,
  insertUserTag,
  isTagNameConflict,
  tagNameSchema,
  toUserTagSummary,
} from "#/server/tags/user-tag.ts";

import { recordChange } from "../history.ts";
import { tagSchema } from "../tags.ts";
import { idempotencyKeySchema, writeOnce } from "../writes.ts";
import { defineTool } from "./define-tool.ts";
import { ToolError } from "./tool-error.ts";

const output = z.object({
  tag: tagSchema,
  operationId: z
    .string()
    .describe("Identifies this change in the user's Hoshino activity"),
});

export const createTag = defineTool({
  name: "create_tag",
  title: "Create tag",
  description:
    "Create one tag in the user's catalog. Names ignore case, so an existing tag with the same name is returned as an error with its ID. The user can undo this in Hoshino for 30 days.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  permission: "tags:write",
  input: z.strictObject({
    name: tagNameSchema.describe("1 to 50 characters, trimmed"),
    idempotencyKey: idempotencyKeySchema,
  }),
  output,
  writeCost: () => ({ newTags: 1 }),
  run: async (input, connection) => {
    const { userId } = connection;
    const tag = { id: crypto.randomUUID(), name: input.name };
    const operationId = crypto.randomUUID();

    try {
      return await writeOnce(
        connection,
        { tool: "create_tag", input, output },
        () => ({
          result: { tag, operationId },
          statements: [
            insertUserTag(userId, tag),
            ...recordChange(connection, {
              id: operationId,
              operation: "create_tag",
              tags: [{ ...tag, effect: "created" }],
            }),
          ],
        })
      );
    } catch (error) {
      const existing =
        error instanceof Error &&
        isTagNameConflict(error) &&
        (await findUserTag(userId, input.name));

      if (!existing) {
        throw error;
      }

      throw new ToolError(
        "tag_exists",
        "The user already has a tag with this name. Use its ID.",
        { tag: toUserTagSummary(existing) }
      );
    }
  },
});
