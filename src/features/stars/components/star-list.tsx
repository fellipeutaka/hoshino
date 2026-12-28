import { useQuery } from "@tanstack/react-query";
import {
  CircleAlertIcon,
  FilterXIcon,
  LoaderCircleIcon,
  SearchIcon,
  SearchXIcon,
} from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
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
} from "#/components/ui/item.tsx";
import { activeTagFilter } from "#/features/stars/lib/tag-filter.ts";
import type { TagFilterValue } from "#/features/stars/lib/tag-filter.ts";
import {
  starsFacetsQueryOptions,
  starsListQueryOptions,
} from "#/features/stars/queries.ts";
import type {
  RepositoryAttributeFilters,
  StarSortValue,
} from "#/features/stars/schemas.ts";
import { TagManagementContainer } from "#/features/tags/components/tag-management-container.tsx";
import { userTagsQueryOptions } from "#/features/tags/queries.ts";

import { AttributeFilters } from "./attribute-filters.tsx";
import { LanguageFilter } from "./language-filter.tsx";
import { LibraryExport } from "./library-export.tsx";
import { OwnerFilter } from "./owner-filter.tsx";
import { StarPagination } from "./star-pagination.tsx";
import { StarRepositoryCardContainer } from "./star-repository-card-container.tsx";
import { StarSort } from "./star-sort.tsx";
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

const syncTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  dateStyle: "medium",
  timeStyle: "short",
});

function useStarPage(filters: StarListFilters, sort: StarSortValue) {
  const [page, setPage] = useState(1);

  const query = useQuery(
    starsListQueryOptions({ ...toStarsListInput(filters), page, sort })
  );

  const data = query.isError ? undefined : query.data;

  const pageCount = data
    ? Math.max(1, Math.ceil(data.total / data.pageSize))
    : 1;

  // A sync or tag edit can remove the last item on the current page.
  if (data && page > pageCount && !query.isFetching) {
    setPage(pageCount);
  }

  const missingCreationDates =
    (sort === "created-asc" || sort === "created-desc") &&
    data?.items.some((item) => item.githubCreatedAt === null);

  return { query, data, page, pageCount, setPage, missingCreationDates };
}

const countFormat = new Intl.NumberFormat("en-US");

function ResultSummary({
  page,
  data,
  isError,
}: {
  page: number;
  data?: { total: number; pageSize: number };
  isError: boolean;
}) {
  if (isError) {
    return "We could not load your repositories.";
  }

  if (!data) {
    return (
      <>
        <LoaderCircleIcon
          aria-hidden="true"
          className="mr-2 inline size-4 animate-spin"
        />
        Loading repositories…
      </>
    );
  }

  const { total, pageSize } = data;
  const count = `${countFormat.format(total)} ${total === 1 ? "repository" : "repositories"}`;

  if (total <= pageSize) {
    return count;
  }

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  return `${countFormat.format(start)}–${countFormat.format(end)} of ${count}`;
}

function useResultsFocus(page: number, setPage: (nextPage: number) => void) {
  const focusPage = useRef<number | null>(null);
  const resultsRef = useRef<HTMLParagraphElement>(null);

  const focusResults = useCallback(() => {
    resultsRef.current?.focus({ preventScroll: true });
    resultsRef.current?.scrollIntoView({ behavior: "instant" });
  }, []);

  // Wait for the new status text so focus never announces the previous range.
  useLayoutEffect(() => {
    if (focusPage.current === page) {
      focusPage.current = null;
      focusResults();
    }
  }, [focusResults, page]);

  function changePage(nextPage: number) {
    if (nextPage === page) {
      focusResults();

      return;
    }

    focusPage.current = nextPage;
    setPage(nextPage);
  }

  return { resultsRef, focusResults, changePage };
}

export function StarList() {
  const newTagInputRef = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState(initialStarListFilters);
  const { data: tags } = useQuery(userTagsQueryOptions());

  const filters = {
    ...selection,
    tagFilter: activeTagFilter(selection.tagFilter, tags ?? []),
  };

  const facets = useQuery(starsFacetsQueryOptions());

  const {
    lastSyncedAt,
    owners = [],
    languages: languageOptions = [],
  } = facets.data ?? {};

  const [sort, setSort] = useState<StarSortValue>("starred");

  const { query, data, page, pageCount, setPage, missingCreationDates } =
    useStarPage(filters, sort);

  const { resultsRef, focusResults, changePage } = useResultsFocus(
    page,
    setPage
  );

  const hasFilters = hasActiveFilters(filters);

  function updateFilters(patch: Partial<StarListFilters>) {
    setPage(1);
    setSelection((currentFilters) => ({ ...currentFilters, ...patch }));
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
        {lastSyncedAt && (
          <p className="text-muted-foreground shrink-0 text-xs">
            Last synced{" "}
            <time dateTime={lastSyncedAt.toISOString()}>
              {syncTime.format(lastSyncedAt)} UTC
            </time>
          </p>
        )}
      </div>

      <div className="border-border bg-card flex flex-col gap-4 rounded-xl border p-4 shadow-sm sm:p-5">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(14rem,0.35fr)]">
          <form
            className="flex min-w-0 flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              focusResults();
            }}
          >
            <label className="text-sm font-medium" htmlFor="star-search">
              Search
            </label>
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                enterKeyHint="search"
                id="star-search"
                onChange={(event) => {
                  updateFilters({ search: event.target.value });
                }}
                placeholder="Search starred repositories…"
                type="search"
                value={filters.search}
              />
            </InputGroup>
          </form>

          <OwnerFilter
            onValueChange={(ownerLogin) => {
              updateFilters({ ownerLogin });
            }}
            options={owners}
            value={filters.ownerLogin}
          />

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
            options={tags ?? []}
            value={filters.tagFilter}
          />

          <TagManagementContainer newTagInputRef={newTagInputRef} />
        </div>
      </div>

      {facets.isError && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
          Could not load owners and languages.
          <Button
            onClick={() => {
              void facets.refetch();
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            Retry
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          aria-live="polite"
          className="text-muted-foreground focus-visible:ring-ring scroll-mt-4 rounded-sm text-sm tabular-nums focus-visible:ring-2"
          ref={resultsRef}
          tabIndex={-1}
        >
          <ResultSummary page={page} data={data} isError={query.isError} />
        </p>
        <StarSort
          onValueChange={(value) => {
            setSort(value);
            setPage(1);
          }}
          value={sort}
        />
      </div>

      {missingCreationDates && (
        <p className="text-muted-foreground text-sm">
          Repositories without a creation date appear last. Sync starred repos
          to refresh these dates from GitHub.
        </p>
      )}

      {query.isPending && <div aria-hidden="true" className="min-h-screen" />}

      {query.isError && (
        <Item variant="outline">
          <ItemMedia variant="icon">
            <CircleAlertIcon aria-hidden="true" />
          </ItemMedia>
          <ItemContent>
            <ItemDescription>{query.error.message}</ItemDescription>
          </ItemContent>
          <Button
            onClick={() => {
              void query.refetch();
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            Retry
          </Button>
        </Item>
      )}

      {data?.total === 0 && (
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
                  updateFilters(initialStarListFilters);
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

      {data && data.items.length > 0 && (
        <ItemGroup aria-label="Starred repositories">
          {data.items.map((star) => (
            <StarRepositoryCardContainer
              assignedTags={star.tags}
              availableTags={tags}
              description={star.description}
              fullName={star.fullName}
              githubCreatedAt={star.githubCreatedAt}
              githubRepoId={star.githubRepoId}
              htmlUrl={star.htmlUrl}
              key={star.id}
              language={star.language}
              onCreateTag={() => newTagInputRef.current?.focus()}
              stargazersCount={star.stargazersCount}
              starredAt={star.starredAt}
            />
          ))}
        </ItemGroup>
      )}
      {pageCount > 1 && (
        <StarPagination
          page={page}
          pageCount={pageCount}
          onPageChange={changePage}
        />
      )}
      <LibraryExport />
    </section>
  );
}
