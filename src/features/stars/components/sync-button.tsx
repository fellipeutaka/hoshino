import { useMutation, useQueryClient } from "@tanstack/react-query";

import { starsSyncMutationOptions } from "#/features/stars/queries.ts";

export function SyncButton() {
  const queryClient = useQueryClient();
  const mutation = useMutation(starsSyncMutationOptions());

  return (
    <div>
      <button
        disabled={mutation.isPending}
        onClick={() => {
          mutation.mutate(undefined, {
            onSuccess: () => {
              void queryClient.invalidateQueries();
            },
          });
        }}
        type="button"
      >
        {mutation.isPending ? "Syncing…" : "Sync starred repos"}
      </button>
      {mutation.isSuccess && <p>Synced {mutation.data.count} starred repos.</p>}
      {mutation.isError && <p role="alert">{mutation.error.message}</p>}
    </div>
  );
}
