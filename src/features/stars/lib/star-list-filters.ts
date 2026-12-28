import type { RepositoryAttributeFilters } from "#/features/stars/schemas.ts";

import type { TagFilterValue } from "./tag-filter.ts";

export interface StarListFilters {
  search: string;
  ownerLogin: string;
  languages: string[];
  attributeFilters: RepositoryAttributeFilters;
  tagFilter: TagFilterValue;
}

export const initialStarListFilters: StarListFilters = {
  search: "",
  ownerLogin: "",
  languages: [],
  attributeFilters: {},
  tagFilter: { tagIds: [], includeUntagged: false },
};
