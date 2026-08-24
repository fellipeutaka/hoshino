import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { starsListQueryOptions } from "#/features/stars/queries.ts";
import {
  userTagAssignMutationOptions,
  userTagUnassignMutationOptions,
} from "#/features/tags/queries.ts";

import { StarRepositoryCard } from "./star-repository-card.tsx";
import type { StarRepositoryCardProps } from "./star-repository-card.tsx";

type StarRepositoryCardData = Omit<
  StarRepositoryCardProps,
  "error" | "isPending" | "onAssign" | "onRemove"
>;

export function StarRepositoryCardContainer(props: StarRepositoryCardData) {
  const queryClient = useQueryClient();
  const assignMutation = useMutation(userTagAssignMutationOptions());
  const unassignMutation = useMutation(userTagUnassignMutationOptions());
  const [actionError, setActionError] = useState<Error | null>(null);

  async function runTagAction(action: () => Promise<void>) {
    setActionError(null);

    try {
      await action();
      await queryClient.invalidateQueries({
        queryKey: starsListQueryOptions({}).queryKey,
      });
    } catch (caughtError) {
      setActionError(
        caughtError instanceof Error
          ? caughtError
          : new Error("The repository tag action could not be completed.")
      );
    }
  }

  async function assignTag(tagId: string) {
    await runTagAction(async () => {
      await assignMutation.mutateAsync({
        githubRepoId: props.githubRepoId,
        tagId,
      });
    });
  }

  async function removeTag(tagId: string) {
    await runTagAction(async () => {
      await unassignMutation.mutateAsync({
        githubRepoId: props.githubRepoId,
        tagId,
      });
    });
  }

  return (
    <StarRepositoryCard
      {...props}
      error={actionError}
      isPending={assignMutation.isPending || unassignMutation.isPending}
      onAssign={assignTag}
      onRemove={removeTag}
    />
  );
}
