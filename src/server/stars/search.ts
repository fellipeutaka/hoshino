import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { star, starTag } from "#/db/schema.ts";
import { valueList } from "#/db/value-list.ts";

import {
  countStars,
  readableStars,
  selectStars,
  toStarListItem,
} from "./library.ts";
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

/** Count readable matches together with their IDs. */
function selectMatches(
  access: LibraryAccess,
  { tagIds, includeUntagged }: FilterSelection,
  where?: SQL,
  id: SQLiteColumn | SQL = star.githubRepoId
) {
  const matches = db.select({
    total: count().as("total"),
    ids: sql<string>`json_group_array(${id})`.as("ids"),
  });

  if (!tagIds?.length || includeUntagged) {
    return matches.from(star).where(and(readableStars(access), where));
  }

  const tagged = db
    .selectDistinct({ starId: starTag.starId })
    .from(starTag)
    .where(inArray(starTag.tagId, valueList(tagIds)))
    .as("tagged");

  // SQLite never reorders a cross join. Starting from the assignments reads
  // only tagged repositories, while the planner would read the whole library.
  return matches
    .from(tagged)
    .crossJoin(star)
    .where(and(eq(star.id, tagged.starId), readableStars(access), where));
}

/** Both IDs of every readable match, in a stable order for batching. */
export async function findMatches(
  access: LibraryAccess,
  selection: FilterSelection
) {
  const where = await matchesSelection(access, selection);
  const id = sql`json_array(${star.id}, ${star.githubRepoId}, ${star.visibility})`;
  const [{ ids }] = await selectMatches(access, selection, where, id);

  return z
    .array(z.tuple([z.string(), z.int(), z.enum(["public", "private"])]))
    .parse(JSON.parse(ids))
    .toSorted(([, a], [, b]) => a - b)
    .map(([starId, githubRepoId, visibility]) => ({
      starId,
      githubRepoId,
      visibility,
    }));
}

/**
 * Whether a selection matches exactly these repositories when the condition
 * runs. Put it in the batch that relies on it.
 */
export async function matchesExactly(
  access: LibraryAccess,
  selection: FilterSelection,
  expected: { starIds: string[] } | { githubRepoIds: number[] }
) {
  const where = await matchesSelection(access, selection);
  const byGitHubId = "githubRepoIds" in expected;
  const ids = byGitHubId ? expected.githubRepoIds : expected.starIds;

  const matches = selectMatches(
    access,
    selection,
    where,
    byGitHubId ? star.githubRepoId : star.id
  );

  // Neither list repeats an ID, so the same number and none missing is equal.
  return sql`(select matches.total = ${ids.length} and (select count(*) from json_each(matches.ids) where value in ${valueList(ids)}) = ${ids.length} from ${matches} as matches)`;
}

/**
 * Search the readable library, starting after a position in the same search.
 * Positions keep their meaning only while `syncedAt` and `matches` stay the
 * same. A sync can move repositories across them, and a tag edit can add one
 * that they have already passed.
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

  // Matches change between syncs only by tag, so other searches count once.
  let counting;

  if (selection.tagIds?.length || selection.includeUntagged) {
    counting = selectMatches(access, selection, where);
  } else if (!after) {
    counting = countStars(access, where);
  }

  // One D1 transaction, so the page, total and sync describe the same library.
  const [rows, outcome, counted] = await db.batch([
    selectStars(access, {
      where: and(where, after && follows(after, sort)),
      // One more than requested tells whether another page follows.
      limit: limit + 1,
      orderBy: starOrder[sort],
    }),
    selectSyncOutcome(access.userId),
    ...(counting ? [counting] : []),
  ]);

  const [found] = counted ?? [];
  const total = found?.total ?? after?.total ?? 0;
  const items = rows.slice(0, limit).map(toStarListItem);
  const last = rows.length > limit ? items.at(-1) : undefined;

  return {
    items,
    total,
    /** The position of the next page, if there is one. */
    next: last && positionOf(last, sort, total),
    syncedAt: toSyncOutcome(outcome).lastSyncedAt,
    /** GitHub IDs of all matches if tags select them, otherwise null. */
    matches:
      found && "ids" in found
        ? z.array(z.int()).parse(JSON.parse(found.ids))
        : null,
  };
}
