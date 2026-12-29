import { z } from "zod";

import {
  findUserTag,
  tagNameSchema,
  toUserTagSummary,
} from "#/server/tags/user-tag.ts";

import { requestConfirmation } from "../confirmations.ts";
import { findTags, tagReferenceSchema } from "../tags.ts";
import { idempotencyKeySchema, writeOnce } from "../writes.ts";
import { confirmationOutputSchema } from "./confirmation-output.ts";
import { defineTool } from "./define-tool.ts";
import { ToolError } from "./tool-error.ts";

export const renameTag = defineTool({
  name: "rename_tag",
  title: "Rename tag",
  description:
    "Ask the user to rename one tag across their whole library. Nothing changes until the user opens the returned link and approves it in Hoshino within 15 minutes. Give them the link, then use get_confirmation_status. A change to the tag or its assignments invalidates the link even if the status still says pending.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  permission: "tags:write",
  input: z.strictObject({
    tag: tagReferenceSchema,
    name: tagNameSchema.describe("The new name, 1 to 50 characters, trimmed"),
    idempotencyKey: idempotencyKeySchema,
  }),
  output: confirmationOutputSchema,
  writeCost: () => ({ confirmations: 1 }),
  run: async (input, connection) => {
    const { userId } = connection;

    return await writeOnce(
      connection,
      { tool: "rename_tag", input, output: confirmationOutputSchema },
      async () => {
        const [[tag], holder] = await Promise.all([
          findTags([input.tag], connection),
          findUserTag(userId, input.name),
        ]);

        if (holder && holder.id !== tag.id) {
          throw new ToolError(
            "tag_exists",
            "The user already has another tag with this name.",
            { tag: toUserTagSummary(holder) }
          );
        }

        if (tag.name === input.name) {
          throw new ToolError(
            "invalid_input",
            "The tag already has exactly this name."
          );
        }

        return requestConfirmation(connection, {
          operation: "rename_tag",
          tag,
          newName: input.name,
        });
      }
    );
  },
});
