import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCwIcon } from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { starsSyncMutationOptions } from "#/features/stars/queries.ts";

export function SyncButton() {
  const queryClient = useQueryClient();
  const mutation = useMutation(starsSyncMutationOptions());

  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <Button
        disabled={mutation.isPending}
        onClick={() => {
          mutation.mutate(undefined, {
            onError: (error) => {
              toast.add({
                description: error.message,
                title: "Sync could not be completed.",
                type: "error",
              });
            },
            onSuccess: (data) => {
              toast.add({
                description: `${data.count} starred repos are now up to date.`,
                title: "Sync complete.",
                type: "success",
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
    </div>
  );
}
