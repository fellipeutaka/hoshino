import {
  assignmentsInputSchema,
  assignmentsOutputSchema,
  changeAssignments,
} from "../assignments.ts";
import { defineTool } from "./define-tool.ts";

export const unassignTags = defineTool({
  name: "unassign_tags",
  title: "Remove tags from a repository",
  description:
    "Remove tags from one starred repository. Its other tags and the tags themselves stay. Removing a tag it does not have changes nothing. The user can undo this in Hoshino for 30 days.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  permission: "tags:write",
  input: assignmentsInputSchema,
  output: assignmentsOutputSchema,
  run: async (input, connection) =>
    await changeAssignments("unassign_tags", input, connection),
});
