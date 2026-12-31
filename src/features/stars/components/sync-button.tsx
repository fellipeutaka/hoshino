import { Toast } from "@hamur/ui-react/toast";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "#/components/ui/item.tsx";
import { Toaster } from "#/components/ui/toast.tsx";
import type { starsSyncMutationOptions } from "#/features/stars/queries.ts";
import { immediateMutationOptions } from "#/lib/immediate-mutation.ts";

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
  hidden = false,
  options,
}: {
  hidden?: boolean;
  options: ReturnType<typeof starsSyncMutationOptions>;
}) {
  // Keep the observer alive across session checks. Only mount its private
  // toast portal while the account is verified.
  const toast = useMemo(() => Toast.createToastManager(), []);
  const queryClient = useQueryClient();

  const { data, error, isPending, mutate, reset } = useMutation({
    ...options,
    ...immediateMutationOptions,
  });

  const [githubRetryAt, setGithubRetryAt] = useState<string>();

  const rateLimit =
    isDefinedError(error) &&
    (error.code === "GITHUB_RATE_LIMITED" || error.code === "SYNC_COOLDOWN")
      ? error
      : null;

  useEffect(() => {
    if (hidden || rateLimit || !(data || error)) {
      return;
    }

    if (data) {
      toast.add({
        id: "sync",
        description: data.partial
          ? `${data.count} starred repos are up to date. Some repository attributes could not be refreshed.`
          : `${data.count} starred repos are now up to date.`,
        title: data.partial
          ? "Sync completed with warnings."
          : "Sync complete.",
        type: data.partial ? "warning" : "success",
      });
      void queryClient.invalidateQueries();
    } else if (error) {
      toast.add({
        id: "sync",
        description: error.message,
        title: "Sync could not be completed.",
        type: "error",
      });
    }

    reset();
  }, [data, error, hidden, queryClient, rateLimit, reset, toast]);

  if (hidden) {
    return null;
  }

  return (
    <>
      <Toaster toastManager={toast} />
      <Button
        disabled={isPending}
        onClick={() => {
          if (rateLimit?.code === "GITHUB_RATE_LIMITED") {
            setGithubRetryAt(rateLimit.data.retryAt);
          }

          mutate(undefined);
        }}
        size="sm"
        type="button"
      >
        <RefreshCwIcon
          aria-hidden="true"
          className={isPending ? "animate-spin" : undefined}
          data-icon="inline-start"
        />
        {isPending ? "Syncing…" : "Sync stars"}
      </Button>
      {rateLimit && (
        <Item
          className="bg-background fixed top-16 right-4 z-30 max-w-sm shadow-md"
          role="alert"
          size="xs"
          variant="outline"
        >
          <ItemContent className="min-w-0">
            <ItemTitle className="line-clamp-none">
              {rateLimit.code === "SYNC_COOLDOWN"
                ? "Hoshino limits how often you can sync."
                : "GitHub rate limit reached."}
            </ItemTitle>
            <ItemDescription className="text-foreground line-clamp-none">
              {rateLimit.code === "SYNC_COOLDOWN"
                ? rateLimitDescription(githubRetryAt, rateLimit.data.retryAt)
                : rateLimitDescription(
                    rateLimit.data.retryAt,
                    rateLimit.data.cooldownUntil
                  )}
            </ItemDescription>
          </ItemContent>
        </Item>
      )}
    </>
  );
}
