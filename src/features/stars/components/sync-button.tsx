import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "#/components/ui/item.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { starsSyncMutationOptions } from "#/features/stars/queries.ts";

const retryTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});

function rateLimitDescription(githubRetryAt = "", cooldownUntil = "") {
  const deadline = Math.max(
    Date.parse(githubRetryAt) || 0,
    Date.parse(cooldownUntil) || 0
  );

  if (deadline > Date.now()) {
    // The display omits milliseconds. Never suggest a time before the deadline.
    const time = retryTime.format(Math.ceil(deadline / 1000) * 1000);

    return `Your library is unchanged. Try syncing again after ${time}.`;
  }

  return "Your library is unchanged. Try syncing again later.";
}

export function SyncButton({
  options,
}: {
  options: ReturnType<typeof starsSyncMutationOptions>;
}) {
  const toastId = useId();

  useEffect(
    () => () => {
      toast.close(toastId);
    },
    [toastId]
  );

  const queryClient = useQueryClient();
  const mutation = useMutation({ ...options, retry: false });

  const [rateLimit, setRateLimit] = useState<{
    title: string;
    githubRetryAt?: string;
    cooldownUntil?: string;
  } | null>(null);

  return (
    <>
      <Button
        disabled={mutation.isPending}
        onClick={() => {
          setRateLimit(null);
          mutation.mutate(undefined, {
            onError: (error) => {
              if (
                isDefinedError(error) &&
                (error.code === "GITHUB_RATE_LIMITED" ||
                  error.code === "SYNC_COOLDOWN")
              ) {
                setRateLimit(
                  error.code === "SYNC_COOLDOWN"
                    ? {
                        title: "Hoshino limits how often you can sync.",
                        githubRetryAt: rateLimit?.githubRetryAt,
                        cooldownUntil: error.data.retryAt,
                      }
                    : {
                        title: "GitHub rate limit reached.",
                        githubRetryAt: error.data.retryAt,
                        cooldownUntil: error.data.cooldownUntil,
                      }
                );

                return;
              }

              toast.add({
                id: toastId,
                description: error.message,
                title: "Sync could not be completed.",
                type: "error",
              });
            },
            onSuccess: (data) => {
              const partialMessage =
                "Some repository attributes could not be refreshed.";

              toast.add({
                id: toastId,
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
            <ItemTitle className="line-clamp-none">{rateLimit.title}</ItemTitle>
            <ItemDescription className="text-foreground line-clamp-none">
              {rateLimitDescription(
                rateLimit.githubRetryAt,
                rateLimit.cooldownUntil
              )}
            </ItemDescription>
          </ItemContent>
        </Item>
      )}
    </>
  );
}
