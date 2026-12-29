import { and, eq } from "drizzle-orm";

import { db } from "#/db/index.ts";
import { star, starTag, userTag } from "#/db/schema.ts";

import { readableStars } from "./library.ts";
import type { LibraryAccess } from "./library.ts";
import { selectSyncOutcome, toSyncOutcome } from "./sync-outcome.ts";

/** Count items by name, most frequent first, then in name order, null last. */
function tally<Item>(items: Item[], nameOf: (item: Item) => string | null) {
  const counts = new Map<string | null, { item: Item; count: number }>();

  for (const item of items) {
    const name = nameOf(item);
    const counted = counts.get(name);

    if (counted) {
      counted.count += 1;
    } else {
      counts.set(name, { item, count: 1 });
    }
  }

  return [...counts]
    .toSorted(
      ([a, first], [b, second]) =>
        second.count - first.count ||
        Number(a === null) - Number(b === null) ||
        ((a ?? "") < (b ?? "") ? -1 : 1)
    )
    .map(([, counted]) => counted);
}

/**
 * List every assignment of the user's tags, also to repositories the caller
 * cannot read. Checking those here would read each repository again.
 */
function selectAssignments(userId: string) {
  return db
    .select({ id: userTag.id, name: userTag.name, starId: starTag.starId })
    .from(userTag)
    // SQLite never reorders a cross join, so it starts from the user's tags.
    .crossJoin(starTag)
    .where(and(eq(userTag.userId, userId), eq(starTag.tagId, userTag.id)));
}

/** Count tags of these repositories and ignore every other assignment. */
function summarizeTags(
  stars: { id: string }[],
  assigned: Awaited<ReturnType<typeof selectAssignments>>
) {
  const readable = new Set(stars.map(({ id }) => id));
  const eligible = assigned.filter(({ starId }) => readable.has(starId));

  return {
    // Names are unique in a user's catalog.
    tags: tally(eligible, ({ name }) => name).map(
      ({ item: { id, name }, count }) => ({ id, name, count })
    ),
    untagged:
      readable.size - new Set(eligible.map(({ starId }) => starId)).size,
  };
}

/**
 * Count the whole readable library and tell which sync it comes from. Ask for
 * `tags` only if the caller may read them.
 */
export async function summarizeLibrary(
  access: LibraryAccess,
  { tags }: { tags: boolean }
) {
  // One D1 transaction, so every count and the sync describe the same library.
  // Count here, because grouping in SQLite reads every row a second time.
  const [stars, outcome, assigned] = await db.batch([
    db
      .select({
        id: star.id,
        ownerLogin: star.ownerLogin,
        language: star.language,
        visibility: star.visibility,
      })
      .from(star)
      .where(readableStars(access)),
    selectSyncOutcome(access.userId),
    ...(tags ? [selectAssignments(access.userId)] : []),
  ]);

  return {
    total: stars.length,
    visibility: tally(stars, ({ visibility }) => visibility).map(
      ({ item: { visibility }, count }) => ({ visibility, count })
    ),
    languages: tally(stars, ({ language }) => language).map(
      ({ item: { language }, count }) => ({ language, count })
    ),
    owners: tally(stars, ({ ownerLogin }) => ownerLogin).map(
      ({ item: { ownerLogin }, count }) => ({ ownerLogin, count })
    ),
    tagging: assigned && summarizeTags(stars, assigned),
    outcome: toSyncOutcome(outcome),
  };
}
