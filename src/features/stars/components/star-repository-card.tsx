import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  userTagAssignMutationOptions,
  userTagUnassignMutationOptions,
} from "#/features/tags/queries.ts";
import type { UserTag } from "#/features/tags/schemas.ts";

import { RepositoryTagControl } from "../../tags/components/repository-tag-control.tsx";

interface StarRepositoryCardProps {
  githubRepoId: number;
  fullName: string;
  htmlUrl: string;
  description: string | null;
  assignedTags: readonly UserTag[];
  availableTags: readonly UserTag[];
}

export function StarRepositoryCard({
  githubRepoId,
  fullName,
  htmlUrl,
  description,
  assignedTags,
  availableTags,
}: StarRepositoryCardProps) {
  const queryClient = useQueryClient();
  const assignMutation = useMutation(userTagAssignMutationOptions());
  const unassignMutation = useMutation(userTagUnassignMutationOptions());
  const [actionError, setActionError] = useState<Error | null>(null);

  async function refreshRepositoryLists() {
    await queryClient.invalidateQueries();
  }

  async function assignTag(tagId: string) {
    setActionError(null);

    try {
      await assignMutation.mutateAsync({ githubRepoId, tagId });
      await refreshRepositoryLists();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error
          : new Error("The repository tag action could not be completed.")
      );
    }
  }

  async function removeTag(tagId: string) {
    setActionError(null);

    try {
      await unassignMutation.mutateAsync({ githubRepoId, tagId });
      await refreshRepositoryLists();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error
          : new Error("The repository tag action could not be completed.")
      );
    }
  }

  return (
    <li className="border-border bg-card flex w-full list-none flex-wrap items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="line-clamp-1 flex w-fit items-center gap-2 text-sm leading-snug font-medium">
          <a
            className="underline-offset-2 hover:underline"
            href={htmlUrl}
            rel="noreferrer"
            target="_blank"
          >
            {fullName}
          </a>
        </div>
        {description && (
          <p className="text-muted-foreground line-clamp-2 text-left text-sm leading-normal font-normal">
            {description}
          </p>
        )}
        <RepositoryTagControl
          assignedTags={assignedTags}
          availableTags={availableTags}
          error={actionError}
          githubRepoId={githubRepoId}
          isPending={assignMutation.isPending || unassignMutation.isPending}
          onAssign={assignTag}
          onRemove={removeTag}
          repositoryName={fullName}
        />
      </div>
    </li>
  );
}
