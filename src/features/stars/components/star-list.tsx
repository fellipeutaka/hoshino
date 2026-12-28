import { useQuery } from "@tanstack/react-query";
import {
  CircleAlertIcon,
  FilterXIcon,
  LoaderCircleIcon,
  SearchIcon,
  SearchXIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "#/components/ui/combobox.tsx";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "#/components/ui/empty.tsx";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "#/components/ui/input-group.tsx";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "#/components/ui/item.tsx";
import { activeTagFilter } from "#/features/stars/lib/tag-filter.ts";
import type { TagFilterValue } from "#/features/stars/lib/tag-filter.ts";
import { starsListQueryOptions } from "#/features/stars/queries.ts";
import type { RepositoryAttributeFilters } from "#/features/stars/schemas.ts";
import { TagManagementContainer } from "#/features/tags/components/tag-management-container.tsx";
import { userTagsQueryOptions } from "#/features/tags/queries.ts";

import { AttributeFilters } from "./attribute-filters.tsx";
import { LanguageFilter } from "./language-filter.tsx";
import { StarRepositoryCardContainer } from "./star-repository-card-container.tsx";
import { TagFilter } from "./tag-filter.tsx";

interface StarListFilters {
  search: string;
  ownerLogin: string;
  languages: string[];
  attributeFilters: RepositoryAttributeFilters;
  tagFilter: TagFilterValue;
}

const initialStarListFilters: StarListFilters = {
  search: "",
  ownerLogin: "",
  languages: [],
  attributeFilters: {},
  tagFilter: { tagIds: [], includeUntagged: false },
};

function toStarsListInput(filters: StarListFilters) {
  return {
    search: filters.search || undefined,
    ownerLogin: filters.ownerLogin || undefined,
    languages: filters.languages.length > 0 ? filters.languages : undefined,
    tagIds:
      filters.tagFilter.tagIds.length > 0
        ? filters.tagFilter.tagIds
        : undefined,
    includeUntagged: filters.tagFilter.includeUntagged || undefined,
    ...filters.attributeFilters,
  };
}

function hasActiveFilters(filters: StarListFilters) {
  const hasAttributeFilters = Object.values(filters.attributeFilters).some(
    (value) => value !== undefined
  );

  return (
    [filters.search.trim(), filters.ownerLogin, ...filters.languages].some(
      Boolean
    ) ||
    hasAttributeFilters ||
    filters.tagFilter.tagIds.length > 0 ||
    filters.tagFilter.includeUntagged
  );
}

export function StarList() {
  const [selection, setSelection] = useState(initialStarListFilters);
  const tagsQuery = useQuery(userTagsQueryOptions());

  const filters = {
    ...selection,
    tagFilter: activeTagFilter(selection.tagFilter, tagsQuery.data ?? []),
  };

  // Unfiltered list used to derive filter options (so options don't disappear
  // while another filter is active).
  const allQuery = useQuery(starsListQueryOptions({}));

  const owners: string[] = allQuery.data
    ? [...new Set(allQuery.data.map((s) => s.ownerLogin))].toSorted()
    : [];

  const languageOptions: string[] = allQuery.data
    ? [
        ...new Set(
          allQuery.data
            .map((s) => s.language)
            .filter((language): language is string => Boolean(language))
        ),
      ].toSorted()
    : [];

  const query = useQuery(starsListQueryOptions(toStarsListInput(filters)));

  const hasFilters = hasActiveFilters(filters);

  function updateFilters(patch: Partial<StarListFilters>) {
    setSelection((currentFilters) => ({ ...currentFilters, ...patch }));
  }

  function clearFilters() {
    setSelection(initialStarListFilters);
  }

  return (
    <section
      aria-labelledby="repository-index-heading"
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <h2
            className="text-xl font-semibold tracking-tight sm:text-2xl"
            id="repository-index-heading"
          >
            Starred repositories
          </h2>
          <p className="text-muted-foreground max-w-prose text-sm">
            Search your saved GitHub knowledge by repository name, owner,
            language, or repository attribute.
          </p>
        </div>
        {query.data && !query.isError && (
          <p className="text-muted-foreground shrink-0 text-sm">
            {query.data.length}{" "}
            {query.data.length === 1 ? "repository" : "repositories"}
          </p>
        )}
      </div>

      <div className="border-border bg-card flex flex-col gap-4 rounded-xl border p-4 shadow-sm sm:p-5">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(14rem,0.35fr)]">
          <div className="flex min-w-0 flex-col gap-2">
            <label className="text-sm font-medium" htmlFor="star-search">
              Search
            </label>
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                id="star-search"
                onChange={(event) => {
                  updateFilters({ search: event.target.value });
                }}
                placeholder="Search starred repositories…"
                type="search"
                value={filters.search}
              />
            </InputGroup>
          </div>

          <div className="flex min-w-0 flex-col gap-2">
            <label className="text-sm font-medium" htmlFor="owner-filter">
              Owner or organization
            </label>
            <Combobox
              items={owners}
              onValueChange={(value) => {
                updateFilters({ ownerLogin: value ?? "" });
              }}
              value={filters.ownerLogin || null}
            >
              <ComboboxInput
                aria-label="Filter by owner or organization"
                id="owner-filter"
                placeholder="All owners"
                showClear
              />
              <ComboboxContent>
                <ComboboxEmpty>No owners match that search.</ComboboxEmpty>
                <ComboboxList>
                  {(owner: string) => (
                    <ComboboxItem key={owner} value={owner}>
                      {owner}
                    </ComboboxItem>
                  )}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
          </div>

          <LanguageFilter
            onValueChange={(languages) => {
              updateFilters({ languages });
            }}
            options={languageOptions}
            value={filters.languages}
          />

          <AttributeFilters
            onValueChange={(attributeFilters) => {
              updateFilters({ attributeFilters });
            }}
            value={filters.attributeFilters}
          />

          <TagFilter
            onValueChange={(tagFilter) => {
              updateFilters({ tagFilter });
            }}
            options={tagsQuery.data ?? []}
            value={filters.tagFilter}
          />

          <TagManagementContainer />
        </div>
      </div>

      {query.isPending && (
        <Item aria-busy="true" aria-live="polite" variant="muted">
          <ItemMedia variant="icon">
            <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Loading…</ItemTitle>
            <ItemDescription>Preparing your repository index.</ItemDescription>
          </ItemContent>
        </Item>
      )}

      {query.isError && (
        <Item role="alert" variant="outline">
          <ItemMedia variant="icon">
            <CircleAlertIcon aria-hidden="true" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>We could not load your repositories.</ItemTitle>
            <ItemDescription>{query.error.message}</ItemDescription>
          </ItemContent>
        </Item>
      )}

      {query.data && query.data.length === 0 && (
        <Empty className="border-border bg-card border py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchXIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              {hasFilters
                ? "No matching repositories"
                : "No starred repositories yet"}
            </EmptyTitle>
            <EmptyDescription>
              {hasFilters
                ? "Try a different search, owner, language, tag, or repository attribute filter."
                : "Sync your GitHub stars to populate your personal index."}
            </EmptyDescription>
          </EmptyHeader>
          {hasFilters && (
            <EmptyContent>
              <Button
                onClick={() => {
                  clearFilters();
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                <FilterXIcon aria-hidden="true" data-icon="inline-start" />
                Clear filters
              </Button>
            </EmptyContent>
          )}
        </Empty>
      )}

      {query.data && query.data.length > 0 && (
        <ItemGroup aria-label="Starred repositories">
          {query.data.map((star) => (
            <StarRepositoryCardContainer
              assignedTags={star.tags}
              availableTags={tagsQuery.data ?? []}
              description={star.description}
              fullName={star.fullName}
              githubRepoId={star.githubRepoId}
              htmlUrl={star.htmlUrl}
              key={star.id}
            />
          ))}
        </ItemGroup>
      )}
    </section>
  );
}
