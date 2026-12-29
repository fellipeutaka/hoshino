import { ORPCError } from "@orpc/server";
import { env, exports } from "cloudflare:workers";
import {
  and,
  asc,
  count as countRows,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { caseFold } from "unicode-case-folding";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { star, starTag } from "#/db/schema.ts";
import type { RepositoryVisibility } from "#/db/schema.ts";
import { authorized } from "#/server/middleware/auth.ts";
import { GithubRateLimitError } from "#/server/stars/github-rate-limit-error.ts";
import { manualStarSync as productionManualStarSync } from "#/server/stars/manual-sync-adapters.ts";
import { GithubReconnectRequiredError } from "#/server/stars/manual-sync.ts";
import type { ManualStarSync } from "#/server/stars/manual-sync.ts";
import {
  selectSyncOutcome,
  toSyncOutcome,
} from "#/server/stars/sync-outcome.ts";
import { toUserTagSummary } from "#/server/tags/user-tag.ts";
import type { UserTagSummary } from "#/server/tags/user-tag.ts";

function githubRateLimitData(retryAt: string | undefined, expiresAt: number) {
  if (!retryAt) {
    return {};
  }

  return expiresAt > Date.parse(retryAt)
    ? { retryAt, cooldownUntil: new Date(expiresAt).toISOString() }
    : { retryAt };
}

function reportManualSync(
  outcome:
    | "success"
    | "partial"
    | "github_rate_limited"
    | "reconnect_required"
    | "local_throttled"
    | "service_failure"
) {
  console.info({ event: "manual_sync", outcome });
}

function syncFailureOutcome(error: ORPCError<string, unknown> | undefined) {
  if (error?.code === "SYNC_COOLDOWN") {
    return "local_throttled";
  }

  if (error?.code === "GITHUB_RATE_LIMITED") {
    return "github_rate_limited";
  }

  if (error?.code === "PRECONDITION_FAILED") {
    return "reconnect_required";
  }

  return "service_failure";
}

export function createManualSyncProcedure(
  manualStarSync: ManualStarSync = productionManualStarSync
) {
  return authorized
    .errors({
      SYNC_COOLDOWN: {
        status: 429,
        message: "Manual sync cooldown active",
        data: z.object({ retryAt: z.iso.datetime() }),
      },
      GITHUB_RATE_LIMITED: {
        status: 429,
        message: "GitHub API rate limit exceeded",
        data: z.object({
          retryAt: z.iso.datetime().optional(),
          cooldownUntil: z.iso.datetime().optional(),
        }),
      },
    })
    .use(async ({ next }) => {
      try {
        return await next();
      } catch (error) {
        reportManualSync(
          syncFailureOutcome(error instanceof ORPCError ? error : undefined)
        );
        throw error;
      }
    })
    .handler(async ({ context, errors }) => {
      const storage = exports.AuthStorage.getByName(
        `manual-sync:${context.user.id}`
      );

      const cooldown = await storage.startCooldown(
        "sync",
        env.MANUAL_SYNC_COOLDOWN_SECONDS
      );

      if (!cooldown.started) {
        throw errors.SYNC_COOLDOWN({
          data: { retryAt: new Date(cooldown.expiresAt).toISOString() },
        });
      }

      try {
        const { count, partial } = await manualStarSync(context.user.id);

        reportManualSync(partial ? "partial" : "success");

        return { count, partial };
      } catch (error) {
        if (error instanceof GithubRateLimitError) {
          throw errors.GITHUB_RATE_LIMITED({
            data: githubRateLimitData(error.retryAt, cooldown.expiresAt),
          });
        }

        if (error instanceof GithubReconnectRequiredError) {
          throw new ORPCError("PRECONDITION_FAILED", {
            message: error.message,
          });
        }

        // The owner FKs guard the entire D1 batch if deletion won the race.
        if (
          error instanceof Error &&
          error.message.includes("SQLITE_CONSTRAINT_FOREIGNKEY")
        ) {
          throw new ORPCError("UNAUTHORIZED");
        }

        throw error;
      }
    });
}

export const sync = createManualSyncProcedure();

const pageSize = 25;

const starsListInputSchema = z.object({
  page: z
    .number()
    .int()
    .positive()
    .max(Math.floor(Number.MAX_SAFE_INTEGER / pageSize))
    .optional(),
  sort: z
    .enum(["starred", "stars-desc", "stars-asc", "created-desc", "created-asc"])
    .optional(),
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
  // The visibility filters read the classification, not the isPrivate flag.
  isPublic: z.boolean().optional(),
  isPrivate: z.boolean().optional(),
  isInternal: z.boolean().optional(),
  isFork: z.boolean().optional(),
  isSource: z.boolean().optional(),
  isTemplate: z.boolean().optional(),
  isArchived: z.boolean().optional(),
  isMirror: z.boolean().optional(),
  isSponsorable: z.boolean().optional(),
});

type StarRow = Omit<
  typeof star.$inferSelect,
  "syncId" | "searchName" | "searchDescription"
>;

export interface StarListItem extends StarRow {
  tags: UserTagSummary[];
}

type ListStarsInput = z.infer<typeof starsListInputSchema> & { userId: string };

export type ListStars = (input: ListStarsInput) => Promise<{
  items: StarListItem[];
  total: number;
  pageSize: number;
}>;

function activeLibrary(userId: string) {
  return and(eq(star.userId, userId), eq(star.isStarred, true));
}

// The unique GitHub ID breaks ties in the same direction as the index scan.
const starOrder = {
  starred: [desc(star.starredAt), desc(star.githubRepoId)],
  "stars-desc": [desc(star.stargazersCount), desc(star.githubRepoId)],
  "stars-asc": [asc(star.stargazersCount), asc(star.githubRepoId)],
  "created-desc": [desc(star.githubCreatedAt), desc(star.githubRepoId)],
  "created-asc": [
    sql`${asc(star.githubCreatedAt)} nulls last`,
    asc(star.githubRepoId),
  ],
};

// Each selection occupies one of D1's 100 parameters, regardless of length.
function selectedValues(values: string[]) {
  return sql`(select value from json_each(${JSON.stringify(values)}))`;
}

function includesSearchTerm(text: string | null, term: string) {
  return text !== null && caseFold(text.normalize()).includes(term);
}

// SQLite LIKE only folds ASCII. Sync stores normalized, case-folded fields
// for literal instr() searches. Only pre-migration rows need Worker folding.
async function searchFilter(userId: string, search: string) {
  const term = caseFold(search.normalize());

  const legacy = await db
    .select({ id: star.id, name: star.name, description: star.description })
    .from(star)
    .where(and(activeLibrary(userId), isNull(star.searchName)));

  const matchingIds = legacy.flatMap(({ id, name, description }) =>
    includesSearchTerm(name, term) || includesSearchTerm(description, term)
      ? [id]
      : []
  );

  return or(
    sql`instr(${star.searchName}, ${term}) > 0`,
    sql`instr(${star.searchDescription}, ${term}) > 0`,
    matchingIds.length
      ? and(
          isNull(star.searchName),
          inArray(star.id, selectedValues(matchingIds))
        )
      : undefined
  );
}

// SQL comparisons with null never match, so unknown visibility satisfies
// neither a required nor an excluded value.
function visibilityFilter(value: RepositoryVisibility, selected?: boolean) {
  const compare = selected ? eq : ne;

  return selected === undefined ? undefined : compare(star.visibility, value);
}

const listStarsFromDatabase: ListStars = async ({
  page = 1,
  sort = "starred",
  userId,
  search,
  ownerLogin,
  languages,
  tagIds,
  includeUntagged,
  isPublic,
  isPrivate,
  isInternal,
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

  const where = and(
    activeLibrary(userId),
    search ? await searchFilter(userId, search) : undefined,
    ownerLogin ? eq(star.ownerLogin, ownerLogin) : undefined,
    languages?.length
      ? inArray(star.language, selectedValues(languages))
      : undefined,
    tagFilter,
    visibilityFilter("public", isPublic),
    visibilityFilter("private", isPrivate),
    visibilityFilter("internal", isInternal),
    isFork === undefined ? undefined : eq(star.isFork, isFork),
    isSource === undefined ? undefined : eq(star.isFork, !isSource),
    isTemplate === undefined ? undefined : eq(star.isTemplate, isTemplate),
    isArchived === undefined ? undefined : eq(star.isArchived, isArchived),
    isMirror === undefined ? undefined : eq(star.isMirror, isMirror),
    isSponsorable === undefined
      ? undefined
      : eq(star.isSponsorable, isSponsorable)
  );

  // Read the count and page in the same D1 transaction, including when a sync
  // or tag change has just removed the last item from the requested page.
  const [[{ total }], stars] = await db.batch([
    db.select({ total: countRows() }).from(star).where(where),
    db.query.star.findMany({
      columns: { syncId: false, searchName: false, searchDescription: false },
      where,
      limit: pageSize,
      offset: (page - 1) * pageSize,
      orderBy: starOrder[sort],
      with: {
        tagAssignments: {
          where: eq(starTag.userId, userId),
          with: {
            tag: true,
          },
        },
      },
    }),
  ]);

  const items = stars.map(({ tagAssignments, ...starRow }) => ({
    ...starRow,
    tags: tagAssignments.map(({ tag }) => toUserTagSummary(tag)),
  }));

  return { items, total, pageSize };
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

// Filter options describe the entire active library, independently of the page.
// Freshness comes from the committed sync, which can leave that library empty.
export const facets = authorized.handler(async ({ context }) => {
  const where = activeLibrary(context.user.id);

  const [owners, languages, outcome] = await db.batch([
    db
      .selectDistinct({ owner: star.ownerLogin })
      .from(star)
      .where(where)
      .orderBy(asc(star.ownerLogin)),
    db
      .selectDistinct({ language: star.language })
      .from(star)
      .where(where)
      .orderBy(asc(star.language)),
    selectSyncOutcome(context.user.id),
  ]);

  return {
    owners: owners.map(({ owner }) => owner),
    languages: languages.flatMap(({ language }) =>
      language ? [language] : []
    ),
    ...toSyncOutcome(outcome),
  };
});

export default {
  facets,
  sync,
  list,
};
