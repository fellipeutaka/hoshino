import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCwIcon } from "lucide-react";
import { useState } from "react";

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

function rateLimitDescription(retryAt?: string) {
  const date = retryAt ? new Date(retryAt) : null;

  if (date && date.getTime() > Date.now()) {
    const time = retryTime.format(date);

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

  const [rateLimit, setRateLimit] = useState<string | null>(null);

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
                error.code === "GITHUB_RATE_LIMITED"
              ) {
                setRateLimit(rateLimitDescription(error.data.retryAt));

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
              {rateLimit}
            </ItemDescription>
          </ItemContent>
        </Item>
      )}
    </>
  );
}
