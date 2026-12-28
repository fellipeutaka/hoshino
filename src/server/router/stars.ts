import { ORPCError } from "@orpc/server";
import { and, eq, exists, inArray, notExists, or, sql } from "drizzle-orm";
import { caseFold } from "unicode-case-folding";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { star, starTag } from "#/db/schema.ts";
import { authorized } from "#/server/middleware/auth.ts";
import { GithubRateLimitError } from "#/server/stars/github-rate-limit-error.ts";
import { manualStarSync as productionManualStarSync } from "#/server/stars/manual-sync-adapters.ts";
import { GithubReconnectRequiredError } from "#/server/stars/manual-sync.ts";
import type { ManualStarSync } from "#/server/stars/manual-sync.ts";
import { toUserTagSummary } from "#/server/tags/user-tag.ts";
import type { UserTagSummary } from "#/server/tags/user-tag.ts";

export function createManualSyncProcedure(
  manualStarSync: ManualStarSync = productionManualStarSync
) {
  return authorized
    .errors({
      GITHUB_RATE_LIMITED: {
        status: 429,
        message: "GitHub API rate limit exceeded",
        data: z.object({ retryAt: z.iso.datetime().optional() }),
      },
    })
    .handler(async ({ context, errors }) => {
      try {
        const { count, partial } = await manualStarSync(context.user.id);

        return { count, partial };
      } catch (error) {
        if (error instanceof GithubRateLimitError) {
          throw errors.GITHUB_RATE_LIMITED({
            data: error.retryAt ? { retryAt: error.retryAt } : {},
          });
        }

        if (error instanceof GithubReconnectRequiredError) {
          throw new ORPCError("PRECONDITION_FAILED", {
            message: error.message,
          });
        }

        throw error;
      }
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
  tagIds: z
    .array(z.string().trim())
    .transform((tagIds) => [...new Set(tagIds)].filter(Boolean))
    .optional(),
  includeUntagged: z.boolean().optional(),
  // FR-006: filter by repository attributes. Undefined leaves a filter inactive.
  isPrivate: z.boolean().optional(),
  isFork: z.boolean().optional(),
  isSource: z.boolean().optional(),
  isTemplate: z.boolean().optional(),
  isArchived: z.boolean().optional(),
  isMirror: z.boolean().optional(),
  isSponsorable: z.boolean().optional(),
});

type StarRow = Omit<typeof star.$inferSelect, "syncId">;

export interface StarListItem extends StarRow {
  tags: UserTagSummary[];
}

interface ListStarsInput {
  userId: string;
  search?: string;
  ownerLogin?: string;
  languages?: string[];
  tagIds?: string[];
  includeUntagged?: boolean;
  isPrivate?: boolean;
  isFork?: boolean;
  isSource?: boolean;
  isTemplate?: boolean;
  isArchived?: boolean;
  isMirror?: boolean;
  isSponsorable?: boolean;
}

type ListStars = (input: ListStarsInput) => Promise<StarListItem[]>;

// Each selection occupies one of D1's 100 parameters, regardless of length.
function selectedValues(values: string[]) {
  return sql`(select value from json_each(${JSON.stringify(values)}))`;
}

function includesSearchTerm(text: string | null, term: string) {
  return text !== null && caseFold(text.normalize()).includes(term);
}

const listStarsFromDatabase: ListStars = async ({
  userId,
  search,
  ownerLogin,
  languages,
  tagIds,
  includeUntagged,
  isPrivate,
  isFork,
  isSource,
  isTemplate,
  isArchived,
  isMirror,
  isSponsorable,
}) => {
  const tagFilter =
    tagIds?.length || includeUntagged
      ? or(
          tagIds?.length
            ? exists(
                db
                  .select({ starId: starTag.starId })
                  .from(starTag)
                  .where(
                    and(
                      eq(starTag.starId, star.id),
                      eq(starTag.userId, userId),
                      inArray(starTag.tagId, selectedValues(tagIds))
                    )
                  )
              )
            : undefined,
          includeUntagged
            ? notExists(
                db
                  .select({ starId: starTag.starId })
                  .from(starTag)
                  .where(
                    and(eq(starTag.starId, star.id), eq(starTag.userId, userId))
                  )
              )
            : undefined
        )
      : undefined;

  const stars = await db.query.star.findMany({
    columns: { syncId: false },
    where: and(
      eq(star.userId, userId),
      eq(star.isStarred, true),
      ownerLogin ? eq(star.ownerLogin, ownerLogin) : undefined,
      languages?.length
        ? inArray(star.language, selectedValues(languages))
        : undefined,
      tagFilter,
      isPrivate === undefined ? undefined : eq(star.isPrivate, isPrivate),
      isFork === undefined ? undefined : eq(star.isFork, isFork),
      isSource === undefined ? undefined : eq(star.isFork, !isSource),
      isTemplate === undefined ? undefined : eq(star.isTemplate, isTemplate),
      isArchived === undefined ? undefined : eq(star.isArchived, isArchived),
      isMirror === undefined ? undefined : eq(star.isMirror, isMirror),
      isSponsorable === undefined
        ? undefined
        : eq(star.isSponsorable, isSponsorable)
    ),
    with: {
      tagAssignments: {
        where: eq(starTag.userId, userId),
        with: {
          tag: true,
        },
      },
    },
    orderBy: (fields, { desc }) => desc(fields.starredAt),
  });

  // SQLite LIKE folds ASCII only and D1 limits pattern length. Apply literal
  // Unicode search in the Worker after D1 has scoped and filtered the library.
  const term = search && caseFold(search.normalize());

  const matches = term
    ? stars.filter(
        ({ name, description }) =>
          includesSearchTerm(name, term) ||
          includesSearchTerm(description, term)
      )
    : stars;

  return matches.map(({ tagAssignments, ...starRow }) => ({
    ...starRow,
    tags: tagAssignments.map(({ tag }) => toUserTagSummary(tag)),
  }));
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
