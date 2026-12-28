import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { starsListQueryOptions } from "#/features/stars/queries.ts";
import {
  userTagCreateMutationOptions,
  userTagDeleteMutationOptions,
  userTagRenameMutationOptions,
  userTagsQueryOptions,
} from "#/features/tags/queries.ts";

import { TagManagement } from "./tag-management.tsx";
import type { TagManagementProps } from "./tag-management.tsx";

export function TagManagementContainer({
  newTagInputRef,
}: Pick<TagManagementProps, "newTagInputRef">) {
  const queryClient = useQueryClient();
  const tagsQuery = useQuery(userTagsQueryOptions());
  const createTagMutation = useMutation(userTagCreateMutationOptions());
  const renameTagMutation = useMutation(userTagRenameMutationOptions());
  const deleteTagMutation = useMutation(userTagDeleteMutationOptions());

  async function refreshTags() {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: starsListQueryOptions({}).queryKey,
      }),
      queryClient.invalidateQueries({
        queryKey: userTagsQueryOptions().queryKey,
      }),
    ]);
  }

  async function createTag(name: string) {
    await createTagMutation.mutateAsync({ name });
    await refreshTags();
  }

  async function renameTag(tagId: string, name: string) {
    await renameTagMutation.mutateAsync({ tagId, name });
    await refreshTags();
  }

  async function deleteTag(tagId: string) {
    await deleteTagMutation.mutateAsync({ tagId });
    await refreshTags();
  }

  return (
    <TagManagement
      error={tagsQuery.error}
      isPending={tagsQuery.isPending}
      newTagInputRef={newTagInputRef}
      onCreate={createTag}
      onDelete={deleteTag}
      onRename={renameTag}
      tags={tagsQuery.data ?? []}
    />
  );
}
