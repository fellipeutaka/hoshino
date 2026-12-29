import { z } from "zod";

import { requestConfirmation } from "../confirmations.ts";
import { findTags, tagReferenceSchema } from "../tags.ts";
import { idempotencyKeySchema, writeOnce } from "../writes.ts";
import { confirmationOutputSchema } from "./confirmation-output.ts";
import { defineTool } from "./define-tool.ts";

export const deleteTag = defineTool({
  name: "delete_tag",
  title: "Delete tag",
  description:
    "Ask the user to delete one tag and remove it from every repository in their library, including those you cannot see. Nothing changes until the user opens the returned link and approves it in Hoshino within 15 minutes. Give them the link, then use get_confirmation_status. A change to the tag or its assignments invalidates the link even if the status still says pending. To remove a tag from only some repositories, use unassign_tags.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  permission: "tags:write",
  input: z.strictObject({
    tag: tagReferenceSchema,
    idempotencyKey: idempotencyKeySchema,
  }),
  output: confirmationOutputSchema,
  writeCost: () => ({ confirmations: 1 }),
  run: async (input, connection) =>
    await writeOnce(
      connection,
      { tool: "delete_tag", input, output: confirmationOutputSchema },
      async () => {
        const [tag] = await findTags([input.tag], connection);

        return requestConfirmation(connection, {
          operation: "delete_tag",
          tag,
        });
      }
    ),
});
