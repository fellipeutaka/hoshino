import { and, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { star } from "#/db/schema.ts";
import { authorized } from "#/server/middleware/auth.ts";
import { manualStarSync as productionManualStarSync } from "#/server/stars/manual-sync-adapters.ts";
import type { ManualStarSync } from "#/server/stars/manual-sync.ts";

export function createManualSyncProcedure(
  manualStarSync: ManualStarSync = productionManualStarSync
) {
  return authorized.handler(async ({ context }) => {
    const { count } = await manualStarSync(context.user.id);
    return { count };
  });
}

export const sync = createManualSyncProcedure();

// FR-003: full-text search — repos by name/description, scoped to the caller's stars.
// FR-004: owner/org filter — filter by ownerLogin.
export const list = authorized
  .input(
    z.object({
      search: z.string().trim().optional(),
      ownerLogin: z.string().trim().optional(),
    })
  )
  .handler(async ({ context, input }) => {
    const searchTerm = input.search ? `%${input.search}%` : null;

    return await db.query.star.findMany({
      where: and(
        eq(star.userId, context.user.id),
        searchTerm
          ? or(
              ilike(star.name, searchTerm),
              ilike(star.description, searchTerm)
            )
          : undefined,
        input.ownerLogin ? eq(star.ownerLogin, input.ownerLogin) : undefined
      ),
      orderBy: (fields, { desc }) => desc(fields.starredAt),
    });
  });

export default {
  sync,
  list,
};
