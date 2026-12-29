import { assignmentCost } from "../assignment-cost.ts";
import { assignInputSchema } from "../assignment-plan.ts";
import { assignmentsOutputSchema, changeAssignments } from "../assignments.ts";
import { defineTool } from "./define-tool.ts";

export const assignTags = defineTool({
  name: "assign_tags",
  title: "Assign tags",
  description:
    "Add tags to up to 500 starred repositories and keep their other tags. Select them with assignments (own tags for each), repositories or filters (same tags for all). For larger filters, use progress.continuation with a new key for each next batch. All or nothing per batch: one repository or tag that does not resolve changes nothing. Adding a tag a repository already has changes nothing. Tags must exist unless createMissingTags is true. Set dryRun to preview a batch first, then apply it with previewId. The user can undo this in Hoshino for 30 days.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  permission: "tags:write",
  input: assignInputSchema,
  output: assignmentsOutputSchema,
  writeCost: (input) => assignmentCost(input, "assign"),
  run: async (input, connection) =>
    await changeAssignments("assign_tags", input, connection),
});
