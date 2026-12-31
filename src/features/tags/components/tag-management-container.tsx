import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { XIcon } from "lucide-react";
import type { RefObject } from "react";

import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { starsListQueryOptions } from "#/features/stars/queries.ts";
import {
  userTagCreateMutationOptions,
  userTagDeleteMutationOptions,
  userTagRenameMutationOptions,
  userTagsQueryOptions,
} from "#/features/tags/queries.ts";

import { TagManagement } from "./tag-management.tsx";

interface ManageTagsDialogProps {
  newTagInputRef?: RefObject<HTMLInputElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function TagManagementContainer({
  newTagInputRef,
  open,
  onOpenChange,
}: ManageTagsDialogProps) {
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

  const tags = tagsQuery.data ?? [];

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="p-0" initialFocus={newTagInputRef}>
        <div className="border-border flex items-start justify-between gap-4 border-b px-5 py-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <DialogTitle>Manage tags</DialogTitle>
              <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs font-medium tabular-nums">
                {tags.length} {tags.length === 1 ? "tag" : "tags"}
              </span>
            </div>
            <DialogDescription>
              Create private labels for the starred repositories you want to
              organize.
            </DialogDescription>
          </div>
          <DialogClose
            render={
              <Button
                aria-label="Close"
                size="icon-sm"
                type="button"
                variant="ghost"
              />
            }
          >
            <XIcon aria-hidden="true" />
          </DialogClose>
        </div>
        <div className="overflow-y-auto px-5 py-4">
          <TagManagement
            error={tagsQuery.error}
            isPending={tagsQuery.isPending}
            newTagInputRef={newTagInputRef}
            onCreate={createTag}
            onDelete={deleteTag}
            onRename={renameTag}
            tags={tags}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
