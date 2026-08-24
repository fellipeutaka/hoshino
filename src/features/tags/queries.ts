import { orpc } from "#/lib/orpc.ts";

export function userTagsQueryOptions() {
  return orpc.tags.list.queryOptions();
}

export function userTagCreateMutationOptions() {
  return orpc.tags.create.mutationOptions();
}

export function userTagRenameMutationOptions() {
  return orpc.tags.rename.mutationOptions();
}

export function userTagDeleteMutationOptions() {
  return orpc.tags.delete.mutationOptions();
}

export function userTagAssignMutationOptions() {
  return orpc.tags.assign.mutationOptions();
}

export function userTagUnassignMutationOptions() {
  return orpc.tags.unassign.mutationOptions();
}
