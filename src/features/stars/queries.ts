import type { z } from "zod";

import { orpc } from "#/lib/orpc.ts";
import type { client } from "#/lib/orpc.ts";

import type { starsListInputSchema } from "./schemas.ts";

export type SyncOutcome = Pick<
  Awaited<ReturnType<typeof client.stars.facets>>,
  "lastSyncStatus" | "lastSyncedAt" | "lastCompleteSyncAt"
>;

export function starsSyncMutationOptions() {
  return orpc.stars.sync.mutationOptions();
}

export function starsFacetsQueryOptions() {
  return orpc.stars.facets.queryOptions();
}

export function starsListQueryOptions(
  input: z.infer<typeof starsListInputSchema>
) {
  return orpc.stars.list.queryOptions({ input });
}
