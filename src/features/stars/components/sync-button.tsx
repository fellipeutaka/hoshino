import { isDefinedError } from "@orpc/client";
import type { InferClientErrorUnion } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCwIcon } from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "#/components/ui/item.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { starsSyncMutationOptions } from "#/features/stars/queries.ts";
import type { client } from "#/lib/orpc.ts";

function getRateLimit(
  error: InferClientErrorUnion<typeof client.stars.sync> | null
) {
  return isDefinedError(error) && error.code === "GITHUB_RATE_LIMITED"
    ? error.data
    : null;
}

function rateLimitDescription(retryAt?: string) {
  const date = retryAt ? new Date(retryAt) : null;
  if (date && date.getTime() > Date.now()) {
    const time = date.toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "medium",
    });
    return `Your library is unchanged. Try syncing again after ${time}.`;
  }
  return "Your library is unchanged. Try syncing again later.";
}

export function SyncButton({
  options,
}: {
  options: ReturnType<typeof starsSyncMutationOptions>;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation(options);

  const rateLimit = getRateLimit(mutation.error);

  return (
    <>
      <Button
        disabled={mutation.isPending}
        onClick={() => {
          mutation.mutate(undefined, {
            onError: (error) => {
              if (getRateLimit(error)) {
                return;
              }
              toast.add({
                description: error.message,
                title: "Sync could not be completed.",
                type: "error",
              });
            },
            onSuccess: (data) => {
              const partialMessage =
                "Some repository attributes could not be refreshed.";
              toast.add({
                description: data.partial
                  ? `${data.count} starred repos are up to date. ${partialMessage}`
                  : `${data.count} starred repos are now up to date.`,
                title: data.partial
                  ? "Sync completed with warnings."
                  : "Sync complete.",
                type: data.partial ? "warning" : "success",
              });
              void queryClient.invalidateQueries();
            },
          });
        }}
        size="sm"
        type="button"
      >
        <RefreshCwIcon
          aria-hidden="true"
          className={mutation.isPending ? "animate-spin" : undefined}
          data-icon="inline-start"
        />
        {mutation.isPending ? "Syncing…" : "Sync starred repos"}
      </Button>
      {rateLimit && (
        <Item
          className="max-w-sm basis-full"
          role="alert"
          size="xs"
          variant="outline"
        >
          <ItemContent className="min-w-0">
            <ItemTitle className="line-clamp-none">
              GitHub rate limit reached.
            </ItemTitle>
            <ItemDescription className="text-foreground line-clamp-none">
              {rateLimitDescription(rateLimit.retryAt)}
            </ItemDescription>
          </ItemContent>
        </Item>
      )}
    </>
  );
}
