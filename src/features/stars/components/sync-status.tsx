import { UtcTime } from "#/components/utc-time.tsx";
import type { client } from "#/lib/orpc.ts";

type SyncOutcome = Pick<
  Awaited<ReturnType<typeof client.stars.facets>>,
  "lastSyncStatus" | "lastSyncedAt" | "lastCompleteSyncAt"
>;

export function SyncStatus({
  lastSyncStatus,
  lastSyncedAt,
  lastCompleteSyncAt,
}: SyncOutcome) {
  const isPartial = lastSyncStatus === "partial";

  return (
    <div className="text-muted-foreground shrink-0 text-xs sm:text-right">
      {lastSyncedAt ? (
        <p>
          Last synced <UtcTime value={lastSyncedAt} />
          {isPartial && " (partial)"}
        </p>
      ) : (
        <p>No sync recorded yet</p>
      )}
      {isPartial && (
        <p>
          {lastCompleteSyncAt ? (
            <>
              Last complete sync <UtcTime value={lastCompleteSyncAt} />
            </>
          ) : (
            "No complete sync recorded"
          )}
        </p>
      )}
    </div>
  );
}
