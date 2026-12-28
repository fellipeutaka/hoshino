import type { UserTag } from "#/features/tags/schemas.ts";

export interface TagFilterValue {
  tagIds: string[];
  includeUntagged: boolean;
}

export function activeTagFilter(
  selection: TagFilterValue,
  tags: readonly UserTag[]
): TagFilterValue {
  const available = new Set(tags.map((tag) => tag.id));

  return {
    ...selection,
    tagIds: selection.tagIds.filter((id) => available.has(id)),
  };
}
