import { and, asc, desc, gt, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { star } from "#/db/schema.ts";

import { countStars, selectStars, toStarListItem } from "./library.ts";
import type { LibraryAccess, StarListItem } from "./library.ts";
import { matchesSelection } from "./selection.ts";
import type { FilterSelection } from "./selection.ts";
import { selectSyncOutcome, toSyncOutcome } from "./sync-outcome.ts";

export const starSortSchema = z.enum([
  "starred",
  "stars-desc",
  "stars-asc",
  "created-desc",
  "created-asc",
]);

export type StarSort = z.infer<typeof starSortSchema>;

// The unique GitHub ID breaks ties in the same direction as the index scan.
export const starOrder = {
  starred: [desc(star.starredAt), desc(star.githubRepoId)],
  "stars-desc": [desc(star.stargazersCount), desc(star.githubRepoId)],
  "stars-asc": [asc(star.stargazersCount), asc(star.githubRepoId)],
  "created-desc": [desc(star.githubCreatedAt), desc(star.githubRepoId)],
  "created-asc": [
    sql`${asc(star.githubCreatedAt)} nulls last`,
    asc(star.githubRepoId),
  ],
};

const sortKeys = {
  starred: "starredAt",
  "stars-desc": "stargazersCount",
  "stars-asc": "stargazersCount",
  "created-desc": "githubCreatedAt",
  "created-asc": "githubCreatedAt",
} as const satisfies Record<StarSort, keyof StarListItem>;

/** Where the next page of a search starts. */
export interface SearchPosition {
  /** Matches on all pages, counted once because counting reads the library. */
  total: number;
  /** The sort value of the last repository, or null when it is unknown. */
  value: number | null;
  githubRepoId: number;
}

function positionOf(item: StarListItem, sort: StarSort, total: number) {
  const key = sortKeys[sort];
  const value = item[key];

  return {
    total,
    // Compare stored values. GitHub reports whole seconds, so none is rounded.
    value: value === null ? null : Number(star[key].mapToDriverValue(value)),
    githubRepoId: item.githubRepoId,
  } satisfies SearchPosition;
}

// Continue from a value, not from an offset, so earlier rows cannot shift it.
function follows({ value, githubRepoId }: SearchPosition, sort: StarSort) {
  const column = star[sortKeys[sort]];
  const ascending = sort.endsWith("-asc");
  const laterId = (ascending ? gt : lt)(star.githubRepoId, githubRepoId);

  if (value === null) {
    return and(isNull(column), laterId);
  }

  const position = sql`(${value}, ${githubRepoId})`;

  // Unknown values come last in both directions.
  return or(
    ascending
      ? sql`(${column}, ${star.githubRepoId}) > ${position}`
      : sql`(${column}, ${star.githubRepoId}) < ${position}`,
    column.notNull ? undefined : isNull(column)
  );
}

/**
 * Search the readable library, starting after a position in the same search.
 * Positions keep their meaning only while `syncedAt` stays the same, because a
 * sync can move repositories across them.
 */
export async function searchStars(
  access: LibraryAccess,
  selection: FilterSelection,
  {
    sort,
    limit,
    after,
  }: { sort: StarSort; limit: number; after?: SearchPosition }
) {
  const where = await matchesSelection(access, selection);

  // One D1 transaction, so the page, total and sync describe the same library.
  const [rows, outcome, counted] = await db.batch([
    selectStars(access, {
      where: and(where, after && follows(after, sort)),
      // One more than requested tells whether another page follows.
      limit: limit + 1,
      orderBy: starOrder[sort],
    }),
    selectSyncOutcome(access.userId),
    ...(after ? [] : [countStars(access, where)]),
  ]);

  const total = after?.total ?? counted?.[0]?.total ?? 0;
  const items = rows.slice(0, limit).map(toStarListItem);
  const last = rows.length > limit ? items.at(-1) : undefined;

  return {
    items,
    total,
    /** The position of the next page, if there is one. */
    next: last && positionOf(last, sort, total),
    syncedAt: toSyncOutcome(outcome).lastSyncedAt,
  };
}
