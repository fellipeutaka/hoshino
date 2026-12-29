import { and, eq, sql } from "drizzle-orm";

import { db } from "#/db/index.ts";
import { star, syncOutcome } from "#/db/schema.ts";

export type SyncOutcome =
  | Omit<typeof syncOutcome.$inferSelect, "userId" | "repositoryCount">
  | { lastSyncStatus: "never"; lastSyncedAt: null; lastCompleteSyncAt: null };

// Run this last in the D1 batch that commits the snapshot, so neither can change
// alone and the count includes it.
export function recordSyncOutcome(
  userId: string,
  { complete, syncedAt }: { complete: boolean; syncedAt: Date }
) {
  return db
    .insert(syncOutcome)
    .values({
      userId,
      lastSyncStatus: complete ? "complete" : "partial",
      lastSyncedAt: syncedAt,
      lastCompleteSyncAt: complete ? syncedAt : null,
      repositoryCount: sql`${db.$count(star, and(eq(star.userId, userId), eq(star.isStarred, true)))}`,
    })
    .onConflictDoUpdate({
      target: syncOutcome.userId,
      set: {
        lastSyncStatus: sql`excluded.last_sync_status`,
        lastSyncedAt: sql`excluded.last_synced_at`,
        repositoryCount: sql`excluded.repository_count`,
        // A partial sync keeps the time of the last complete one.
        lastCompleteSyncAt: sql`coalesce(excluded.last_complete_sync_at, ${syncOutcome.lastCompleteSyncAt})`,
      },
    });
}

// Batch this with related library reads, then pass its rows to toSyncOutcome.
export function selectSyncOutcome(userId: string) {
  return db
    .select({
      lastSyncStatus: syncOutcome.lastSyncStatus,
      lastSyncedAt: syncOutcome.lastSyncedAt,
      lastCompleteSyncAt: syncOutcome.lastCompleteSyncAt,
    })
    .from(syncOutcome)
    .where(eq(syncOutcome.userId, userId));
}

export function toSyncOutcome([recorded]: Awaited<
  ReturnType<typeof selectSyncOutcome>
>): SyncOutcome {
  // Libraries synced before outcomes were recorded have no evidence of one.
  return (
    recorded ?? {
      lastSyncStatus: "never",
      lastSyncedAt: null,
      lastCompleteSyncAt: null,
    }
  );
}
