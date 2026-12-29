import { batchLimit, linkLimit } from "./assignment-plan.ts";
import type { AssignmentsInput } from "./assignment-plan.ts";
import { batchTagLimit } from "./tags.ts";

// No catalog lookup before admission. An applied preview could create
// the maximum, whereas a continuation only uses already resolved tags.
function possibleNewTags(input: AssignmentsInput) {
  if (input.previewId !== undefined) {
    return batchTagLimit;
  }

  if (!input.createMissingTags) {
    return 0;
  }

  const references =
    input.tags ?? input.assignments?.flatMap(({ tags }) => tags);

  return Math.min(new Set(references).size, batchTagLimit);
}

export function assignmentCost(
  input: AssignmentsInput | undefined,
  operation: "assign" | "unassign"
) {
  if (!input) {
    return {};
  }

  // Never vary the charge with the contents of a filter result.
  const repositories =
    input.assignments?.length ?? input.repositories?.length ?? batchLimit;

  // A continuation or a preview ID hides the tag count. Reserve the largest
  // possible batch even on a retry, without consulting saved state first.
  const requested =
    input.assignments?.reduce((sum, entry) => sum + entry.tags.length, 0) ??
    (input.tags ? repositories * input.tags.length : linkLimit);

  // A filter may match fewer repositories or reuse equivalent names. The
  // resolved plan checks the actual bound before a preview or edit.
  const links = input.filters ? Math.min(requested, linkLimit) : requested;

  if (input.dryRun) {
    return { repositories, previews: 1, previewLinks: links };
  }

  return {
    repositories,
    links,
    newTags: operation === "assign" ? possibleNewTags(input) : 0,
  };
}
