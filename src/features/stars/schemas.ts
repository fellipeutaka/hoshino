import { z } from "zod";

const starSortSchema = z.enum([
  "starred",
  "stars-desc",
  "stars-asc",
  "created-desc",
  "created-asc",
]);

export type StarSortValue = z.infer<typeof starSortSchema>;

export const starsListInputSchema = z.object({
  page: z.int().positive().optional(),
  sort: starSortSchema.optional(),
  search: z.string().trim().optional(),
  // FR-004: filter by repo owner/organization
  ownerLogin: z.string().trim().optional(),
  // FR-005 / BR-004: filter by one or more primary languages.
  languages: z
    .array(z.string().trim())
    .transform((languages) => [...new Set(languages)].filter(Boolean))
    .optional(),
  // FR-007.3: selected tags and untagged repositories form one OR group.
  tagIds: z
    .array(z.string().trim())
    .transform((tagIds) => [...new Set(tagIds)].filter(Boolean))
    .optional(),
  includeUntagged: z.boolean().optional(),
  // FR-006: filter by repository attributes. Undefined leaves a filter inactive.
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

export const visibilityFilterKeys = [
  "isPublic",
  "isPrivate",
  "isInternal",
] as const;

export const repositoryAttributeKeys = [
  ...visibilityFilterKeys,
  "isFork",
  "isSource",
  "isTemplate",
  "isArchived",
  "isMirror",
  "isSponsorable",
] as const;

export type RepositoryAttributeKey = (typeof repositoryAttributeKeys)[number];

export type RepositoryAttributeFilters = Partial<
  Record<RepositoryAttributeKey, boolean>
>;
