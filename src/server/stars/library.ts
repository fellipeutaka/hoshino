import type { SQL } from "drizzle-orm";
import { and, count, eq, inArray, sql } from "drizzle-orm";

import { db } from "#/db/index.ts";
import { star, starTag } from "#/db/schema.ts";
import type { RepositoryVisibility } from "#/db/schema.ts";
import { toUserTagSummary } from "#/server/tags/user-tag.ts";
import type { UserTagSummary } from "#/server/tags/user-tag.ts";

/**
 * Which active repositories a caller can read. Web and agent requests
 * authenticate separately and each supply their own.
 */
export interface LibraryAccess {
  userId: string;
  /** "all" also covers internal repositories and unknown visibility. */
  visibility: "all" | readonly RepositoryVisibility[];
}

/** The signed-in user reads their whole active library. */
export function ownerAccess(userId: string): LibraryAccess {
  return { userId, visibility: "all" };
}

/** Apply this to every library read, including counts and filter options. */
export function readableStars({ userId, visibility }: LibraryAccess) {
  return and(
    eq(star.userId, userId),
    eq(star.isStarred, true),
    // Unknown visibility is null, which matches no listed value.
    visibility === "all" ? undefined : inArray(star.visibility, [...visibility])
  );
}

type StarRow = Omit<
  typeof star.$inferSelect,
  "syncId" | "searchName" | "searchDescription"
>;

export interface StarListItem extends StarRow {
  tags: UserTagSummary[];
}

/** Select readable repositories with their tags. Can run in a D1 batch. */
export function selectStars(
  access: LibraryAccess,
  query: { where?: SQL; orderBy?: SQL[]; limit?: number; offset?: number }
) {
  return db.query.star.findMany({
    ...query,
    columns: { syncId: false, searchName: false, searchDescription: false },
    where: and(readableStars(access), query.where),
    with: {
      tagAssignments: {
        where: eq(starTag.userId, access.userId),
        with: { tag: true },
      },
    },
  });
}

/** Count readable repositories. Batch it with the page it describes. */
export function countStars(access: LibraryAccess, where?: SQL) {
  return db
    .select({ total: count() })
    .from(star)
    .where(and(readableStars(access), where));
}

export function toStarListItem({
  tagAssignments,
  ...row
}: Awaited<ReturnType<typeof selectStars>>[number]): StarListItem {
  return {
    ...row,
    tags: tagAssignments.map(({ tag }) => toUserTagSummary(tag)),
  };
}

export type RepositoryReference =
  | { githubRepoId: number }
  | { fullName: string };

/**
 * Find readable repositories by GitHub ID or full name. A name can match more
 * than one: a partial sync keeps an entry GitHub no longer lists, even after
 * another repository has taken its name.
 */
export async function findStars(
  access: LibraryAccess,
  reference: RepositoryReference
) {
  const rows = await selectStars(access, {
    // Like GitHub, ignore the case of names, which are always ASCII.
    where:
      "githubRepoId" in reference
        ? eq(star.githubRepoId, reference.githubRepoId)
        : sql`${star.fullName} = ${reference.fullName} collate nocase`,
  });

  return rows.map(toStarListItem);
}

/**
 * Find the internal IDs behind many references, in the same order. Each has as
 * many as `findStars` would return. Takes one parameter per kind of reference.
 */
export async function findStarIds(
  access: LibraryAccess,
  references: RepositoryReference[]
) {
  const requested = sql`json_each(${JSON.stringify(references)}) as requested`;

  // A cross join keeps this order, so each reference is one index lookup.
  const matching = (match: SQL) =>
    db
      .select({
        index: sql<number>`requested.key`.as("requested_index"),
        starId: star.id,
        visibility: star.visibility,
      })
      .from(requested)
      .crossJoin(star)
      .where(and(match, readableStars(access)));

  const matches = await db.batch([
    matching(sql`${star.githubRepoId} = requested.value ->> 'githubRepoId'`),
    matching(
      sql`${star.fullName} = requested.value ->> 'fullName' collate nocase`
    ),
  ]);

  const found = references.map((): string[] => []);

  for (const { index, starId } of matches.flat()) {
    found[index].push(starId);
  }

  return {
    found,
    includesPrivate: matches.some((rows) =>
      rows.some((row) => row.visibility === "private")
    ),
  };
}
