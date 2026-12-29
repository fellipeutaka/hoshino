import {
  assignmentsInputSchema,
  assignmentsOutputSchema,
  changeAssignments,
} from "../assignments.ts";
import { defineTool } from "./define-tool.ts";

export const assignTags = defineTool({
  name: "assign_tags",
  title: "Assign tags",
  description:
    "Add existing tags to one starred repository and keep its other tags. Adding a tag it already has changes nothing. Create missing tags with create_tag first. The user can undo this in Hoshino for 30 days.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  permission: "tags:write",
  input: assignmentsInputSchema,
  output: assignmentsOutputSchema,
  run: async (input, connection) =>
    await changeAssignments("assign_tags", input, connection),
});
