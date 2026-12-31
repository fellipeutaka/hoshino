import { useQuery } from "@tanstack/react-query";
import { CircleAlertIcon, LoaderCircleIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
} from "#/components/ui/item.tsx";
import { initialStarListFilters } from "#/features/stars/lib/star-list-filters.ts";
import type { StarListFilters } from "#/features/stars/lib/star-list-filters.ts";
import { activeTagFilter } from "#/features/stars/lib/tag-filter.ts";
import {
  starsFacetsQueryOptions,
  starsListQueryOptions,
} from "#/features/stars/queries.ts";
import { visibilityFilterKeys } from "#/features/stars/schemas.ts";
import type { StarSortValue } from "#/features/stars/schemas.ts";
import { TagManagementContainer } from "#/features/tags/components/tag-management-container.tsx";
import { userTagsQueryOptions } from "#/features/tags/queries.ts";

import { ResultsBar, useResultsFocus } from "./results-bar.tsx";
import { EmptyStarList, StarFilters } from "./star-filters.tsx";
import { StarPagination } from "./star-pagination.tsx";
import { StarRepositoryCardContainer } from "./star-repository-card-container.tsx";
import { StarSort } from "./star-sort.tsx";
import { SyncStatus } from "./sync-status.tsx";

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

function hasVisibilityFilter({ attributeFilters }: StarListFilters) {
  return visibilityFilterKeys.some(
    (key) => attributeFilters[key] !== undefined
  );
}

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
          className="mr-1.5 inline size-3.5 animate-spin"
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

function usePaginatedResultsFocus(
  page: number,
  setPage: (nextPage: number) => void
) {
  const focusPage = useRef<number | null>(null);
  const { resultsRef, focusResults } = useResultsFocus();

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

function formatTagCount(count: number | undefined) {
  if (count === undefined) {
    return null;
  }

  return `${countFormat.format(count)} ${count === 1 ? "tag" : "tags"}`;
}

export function StarList() {
  const newTagInputRef = useRef<HTMLInputElement>(null);
  const [manageTagsOpen, setManageTagsOpen] = useState(false);
  const [selection, setSelection] = useState(initialStarListFilters);
  const { data: tags } = useQuery(userTagsQueryOptions());

  const filters = {
    ...selection,
    tagFilter: activeTagFilter(selection.tagFilter, tags ?? []),
  };

  const facets = useQuery(starsFacetsQueryOptions());

  const { owners = [], languages: languageOptions = [] } = facets.data ?? {};

  const [sort, setSort] = useState<StarSortValue>("starred");

  const { query, data, page, pageCount, setPage, missingCreationDates } =
    useStarPage(filters, sort);

  const { resultsRef, focusResults, changePage } = usePaginatedResultsFocus(
    page,
    setPage
  );

  const hasFilters = hasActiveFilters(filters);

  function updateFilters(patch: Partial<StarListFilters>) {
    setPage(1);
    setSelection((currentFilters) => ({ ...currentFilters, ...patch }));
  }

  function openManageTags() {
    setManageTagsOpen(true);
  }

  const tagCountLabel = formatTagCount(tags?.length);

  return (
    <section
      aria-labelledby="repository-index-heading"
      className="flex flex-col gap-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1
            className="text-xl font-semibold tracking-tight sm:text-2xl"
            id="repository-index-heading"
          >
            Starred repositories
          </h1>
          {tagCountLabel && (
            <span className="text-muted-foreground text-xs tabular-nums">
              {tagCountLabel}
            </span>
          )}
        </div>
        {facets.data && (
          <div className="lg:hidden">
            <SyncStatus {...facets.data} />
          </div>
        )}
      </div>

      <StarFilters
        filters={filters}
        focusResults={focusResults}
        languageOptions={languageOptions}
        onManageTags={openManageTags}
        owners={owners}
        resultsSlot={
          <ResultsBar
            resultsRef={resultsRef}
            summary={
              <ResultSummary data={data} isError={query.isError} page={page} />
            }
          >
            <StarSort
              onValueChange={(value) => {
                setSort(value);
                setPage(1);
              }}
              value={sort}
            />
          </ResultsBar>
        }
        tags={tags ?? []}
        updateFilters={updateFilters}
      />

      <TagManagementContainer
        newTagInputRef={newTagInputRef}
        onOpenChange={setManageTagsOpen}
        open={manageTagsOpen}
      />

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

      {hasVisibilityFilter(filters) && (
        <p className="text-muted-foreground text-xs">
          Visibility filters leave out repositories with unknown visibility.
          Sync stars to check them with GitHub.
        </p>
      )}

      {missingCreationDates && (
        <p className="text-muted-foreground text-xs">
          Repositories without a creation date appear last. Sync stars to
          refresh these dates from GitHub.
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
        <EmptyStarList
          onClear={
            hasFilters
              ? () => {
                  updateFilters(initialStarListFilters);
                }
              : undefined
          }
        />
      )}

      {data && data.items.length > 0 && (
        <ItemGroup
          aria-label="Starred repositories"
          className="border-border bg-card divide-border gap-0 divide-y overflow-hidden rounded-xl border"
        >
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
              onCreateTag={openManageTags}
              stargazersCount={star.stargazersCount}
              starredAt={star.starredAt}
            />
          ))}
        </ItemGroup>
      )}

      {pageCount > 1 && (
        <StarPagination
          onPageChange={changePage}
          page={page}
          pageCount={pageCount}
        />
      )}
    </section>
  );
}
