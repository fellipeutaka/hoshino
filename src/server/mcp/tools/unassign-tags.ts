import { assignmentCost } from "../assignment-cost.ts";
import { unassignInputSchema } from "../assignment-plan.ts";
import { assignmentsOutputSchema, changeAssignments } from "../assignments.ts";
import { defineTool } from "./define-tool.ts";

export const unassignTags = defineTool({
  name: "unassign_tags",
  title: "Remove tags from repositories",
  description:
    "Remove tags from up to 500 starred repositories. Select them with assignments (own tags for each), repositories or filters (same tags for all). For larger filters, use progress.continuation with a new key for each next batch. All or nothing per batch: one repository or tag that does not resolve changes nothing. Their other tags and the tags themselves stay. Removing a tag a repository does not have changes nothing. Set dryRun to preview a batch first, then apply it with previewId. The user can undo this in Hoshino for 30 days.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  permission: "tags:write",
  input: unassignInputSchema,
  output: assignmentsOutputSchema,
  writeCost: (input) => assignmentCost(input, "unassign"),
  run: async (input, connection) =>
    await changeAssignments("unassign_tags", input, connection),
});
