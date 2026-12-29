import type { client } from "#/lib/orpc.ts";

type SyncOutcome = Pick<
  Awaited<ReturnType<typeof client.stars.facets>>,
  "lastSyncStatus" | "lastSyncedAt" | "lastCompleteSyncAt"
>;

const syncTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  dateStyle: "medium",
  timeStyle: "short",
});

function SyncTime({ value }: { value: Date }) {
  return (
    <time dateTime={value.toISOString()}>{syncTime.format(value)} UTC</time>
  );
}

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
          Last synced <SyncTime value={lastSyncedAt} />
          {isPartial && " (partial)"}
        </p>
      ) : (
        <p>No sync recorded yet</p>
      )}
      {isPartial && (
        <p>
          {lastCompleteSyncAt ? (
            <>
              Last complete sync <SyncTime value={lastCompleteSyncAt} />
            </>
          ) : (
            "No complete sync recorded"
          )}
        </p>
      )}
    </div>
  );
}
