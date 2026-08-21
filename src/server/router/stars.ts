import { and, eq, ilike, inArray, or } from "drizzle-orm";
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

const starsListInputSchema = z.object({
  search: z.string().trim().optional(),
  ownerLogin: z.string().trim().optional(),
  languages: z
    .array(z.string().trim())
    .transform((languages) => [...new Set(languages)].filter(Boolean))
    .optional(),
});

type StarRow = typeof star.$inferSelect;

interface ListStarsInput {
  userId: string;
  search?: string;
  ownerLogin?: string;
  languages?: string[];
}

type ListStars = (input: ListStarsInput) => Promise<StarRow[]>;

const listStarsFromDatabase: ListStars = async ({
  userId,
  search,
  ownerLogin,
  languages,
}) => {
  const searchTerm = search ? `%${search}%` : null;

  return await db.query.star.findMany({
    where: and(
      eq(star.userId, userId),
      searchTerm
        ? or(ilike(star.name, searchTerm), ilike(star.description, searchTerm))
        : undefined,
      ownerLogin ? eq(star.ownerLogin, ownerLogin) : undefined,
      languages?.length ? inArray(star.language, languages) : undefined
    ),
    orderBy: (fields, { desc }) => desc(fields.starredAt),
  });
};

// FR-003: full-text search — repos by name/description, scoped to the caller's stars.
// FR-004: owner/org filter — filter by ownerLogin.
export function createListProcedure(
  listStars: ListStars = listStarsFromDatabase
) {
  return authorized
    .input(starsListInputSchema)
    .handler(
      async ({ context, input }) =>
        await listStars({ userId: context.user.id, ...input })
    );
}

export const list = createListProcedure();

export default {
  sync,
  list,
};
