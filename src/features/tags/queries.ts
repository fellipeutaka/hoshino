import { immediateMutationOptions } from "#/lib/immediate-mutation.ts";
import { orpc } from "#/lib/orpc.ts";

export function userTagsQueryOptions() {
  return orpc.tags.list.queryOptions();
}

export function userTagCreateMutationOptions() {
  return orpc.tags.create.mutationOptions(immediateMutationOptions);
}

export function userTagRenameMutationOptions() {
  return orpc.tags.rename.mutationOptions(immediateMutationOptions);
}

export function userTagDeleteMutationOptions() {
  return orpc.tags.delete.mutationOptions(immediateMutationOptions);
}

export function userTagAssignMutationOptions() {
  return orpc.tags.assign.mutationOptions(immediateMutationOptions);
}

export function userTagUnassignMutationOptions() {
  return orpc.tags.unassign.mutationOptions(immediateMutationOptions);
}
