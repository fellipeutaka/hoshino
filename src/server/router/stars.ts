import { ORPCError } from "@orpc/server";
import { env, exports } from "cloudflare:workers";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { authorized } from "#/server/middleware/auth.ts";
import { GithubRateLimitError } from "#/server/stars/github-rate-limit-error.ts";
import {
  countStars,
  ownerAccess,
  selectStars,
  toStarListItem,
} from "#/server/stars/library.ts";
import type { StarListItem } from "#/server/stars/library.ts";
import { manualStarSync as productionManualStarSync } from "#/server/stars/manual-sync-adapters.ts";
import { GithubReconnectRequiredError } from "#/server/stars/manual-sync.ts";
import type { ManualStarSync } from "#/server/stars/manual-sync.ts";
import { starOrder, starSortSchema } from "#/server/stars/search.ts";
import {
  filterSelectionSchema,
  listFilterValues,
  matchesSelection,
} from "#/server/stars/selection.ts";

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

const starsListInputSchema = filterSelectionSchema.extend({
  page: z
    .number()
    .int()
    .positive()
    .max(Math.floor(Number.MAX_SAFE_INTEGER / pageSize))
    .optional(),
  sort: starSortSchema.optional(),
});

type ListStarsInput = z.infer<typeof starsListInputSchema> & { userId: string };

export type ListStars = (input: ListStarsInput) => Promise<{
  items: StarListItem[];
  total: number;
  pageSize: number;
}>;

const listStarsFromDatabase: ListStars = async ({
  page = 1,
  sort = "starred",
  userId,
  ...selection
}) => {
  const access = ownerAccess(userId);
  const where = await matchesSelection(access, selection);

  // Read the count and page in the same D1 transaction, including when a sync
  // or tag change has just removed the last item from the requested page.
  const [[{ total }], stars] = await db.batch([
    countStars(access, where),
    selectStars(access, {
      where,
      limit: pageSize,
      offset: (page - 1) * pageSize,
      orderBy: starOrder[sort],
    }),
  ]);

  return { items: stars.map(toStarListItem), total, pageSize };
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
  const { owners, languages, outcome } = await listFilterValues(
    ownerAccess(context.user.id)
  );

  return { owners, languages, ...outcome };
});

export default {
  facets,
  sync,
  list,
};
