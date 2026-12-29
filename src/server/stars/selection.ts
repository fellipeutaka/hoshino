import {
  and,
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

import { readableStars } from "./library.ts";
import type { LibraryAccess } from "./library.ts";
import { selectSyncOutcome, toSyncOutcome } from "./sync-outcome.ts";

/**
 * The filter selection of web and agent requests. Every criterion is optional
 * and an absent one is inactive.
 */
export const filterSelectionSchema = z.object({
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

export type FilterSelection = z.infer<typeof filterSelectionSchema>;

// Each selection occupies one of D1's 100 parameters, regardless of length.
function selectedValues(values: string[]) {
  return sql`(select value from json_each(${JSON.stringify(values)}))`;
}

function includesSearchTerm(text: string | null, term: string) {
  return text !== null && caseFold(text.normalize()).includes(term);
}

// SQLite LIKE only folds ASCII. Sync stores normalized, case-folded fields
// for literal instr() searches. Only pre-migration rows need Worker folding.
async function searchFilter(access: LibraryAccess, search: string) {
  const term = caseFold(search.normalize());

  const legacy = await db
    .select({ id: star.id, name: star.name, description: star.description })
    .from(star)
    .where(and(readableStars(access), isNull(star.searchName)));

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

function distinct<Value extends string>(values: (Value | null)[]) {
  return [...new Set(values)]
    .filter((value): value is Value => Boolean(value))
    .toSorted((a, b) => (a < b ? -1 : 1));
}

/**
 * Filter values in the whole readable library, whatever is selected now. The
 * sync outcome comes from the same transaction.
 */
export async function listFilterValues(access: LibraryAccess) {
  // One pass over the library instead of one for each filter.
  const [rows, outcome] = await db.batch([
    db
      .selectDistinct({
        owner: star.ownerLogin,
        language: star.language,
        visibility: star.visibility,
      })
      .from(star)
      .where(readableStars(access)),
    selectSyncOutcome(access.userId),
  ]);

  return {
    owners: distinct(rows.map(({ owner }) => owner)),
    languages: distinct(rows.map(({ language }) => language)),
    visibility: distinct(rows.map(({ visibility }) => visibility)),
    outcome: toSyncOutcome(outcome),
  };
}

/**
 * Match a filter selection. Combine it with `readableStars(access)`, which
 * `selectStars` does for you.
 */
export async function matchesSelection(
  access: LibraryAccess,
  {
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
  }: FilterSelection
) {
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
                      eq(starTag.userId, access.userId),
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
                    and(
                      eq(starTag.starId, star.id),
                      eq(starTag.userId, access.userId)
                    )
                  )
              )
            : undefined
        )
      : undefined;

  return and(
    search ? await searchFilter(access, search) : undefined,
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
}
