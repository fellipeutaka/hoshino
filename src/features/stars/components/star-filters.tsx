import {
  FilterXIcon,
  SearchIcon,
  SearchXIcon,
  TagsIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";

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
import { Separator } from "#/components/ui/separator.tsx";
import { initialStarListFilters } from "#/features/stars/lib/star-list-filters.ts";
import type { StarListFilters } from "#/features/stars/lib/star-list-filters.ts";
import type { UserTag } from "#/features/tags/schemas.ts";

import {
  attributeDefinitions,
  AttributeFilters,
} from "./attribute-filters.tsx";
import { LanguageFilter } from "./language-filter.tsx";
import { LanguageIcon } from "./language-icon.tsx";
import { OwnerFilter } from "./owner-filter.tsx";
import { TagFilter } from "./tag-filter.tsx";

interface StarFiltersProps {
  filters: StarListFilters;
  updateFilters: (patch: Partial<StarListFilters>) => void;
  focusResults: () => void;
  owners: string[];
  languageOptions: string[];
  tags: UserTag[];
  showOwnerAvatars?: boolean;
  searchRef?: RefObject<HTMLInputElement | null>;
  onManageTags?: () => void;
  onClearAll?: () => void;
  resultsSlot?: ReactNode;
  children?: ReactNode;
}

function isEditableElement(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const { tagName } = target;

  return (
    tagName === "INPUT" ||
    tagName === "TEXTAREA" ||
    tagName === "SELECT" ||
    target.isContentEditable
  );
}

interface ActiveChip {
  key: string;
  label: string;
  prefix?: string;
  language?: string;
  onRemove: () => void;
}

function buildActiveChips(
  filters: StarListFilters,
  tags: UserTag[],
  updateFilters: (patch: Partial<StarListFilters>) => void
): ActiveChip[] {
  const chips: ActiveChip[] = [];

  if (filters.ownerLogin) {
    chips.push({
      key: `owner:${filters.ownerLogin}`,
      prefix: "Owner:",
      label: filters.ownerLogin,
      onRemove: () => {
        updateFilters({ ownerLogin: "" });
      },
    });
  }

  for (const language of filters.languages) {
    chips.push({
      key: `lang:${language}`,
      label: language,
      language,
      onRemove: () => {
        updateFilters({
          languages: filters.languages.filter((item) => item !== language),
        });
      },
    });
  }

  const tagNames = new Map(tags.map((tag) => [tag.id, tag.name]));

  for (const tagId of filters.tagFilter.tagIds) {
    const tagName = tagNames.get(tagId);

    if (tagName) {
      chips.push({
        key: `tag:${tagId}`,
        prefix: "Tag:",
        label: tagName,
        onRemove: () => {
          updateFilters({
            tagFilter: {
              ...filters.tagFilter,
              tagIds: filters.tagFilter.tagIds.filter((id) => id !== tagId),
            },
          });
        },
      });
    }
  }

  if (filters.tagFilter.includeUntagged) {
    chips.push({
      key: "tag:untagged",
      prefix: "Tag:",
      label: "Untagged",
      onRemove: () => {
        updateFilters({
          tagFilter: {
            ...filters.tagFilter,
            includeUntagged: false,
          },
        });
      },
    });
  }

  for (const attribute of attributeDefinitions) {
    const current = filters.attributeFilters[attribute.key];

    if (current !== undefined) {
      chips.push({
        key: `attr:${attribute.key}`,
        prefix: `${attribute.label}:`,
        label: current ? "Only" : "Exclude",
        onRemove: () => {
          const nextAttributes = { ...filters.attributeFilters };
          nextAttributes[attribute.key] = undefined;
          updateFilters({ attributeFilters: nextAttributes });
        },
      });
    }
  }

  return chips;
}

export function StarFilters({
  filters,
  updateFilters,
  focusResults,
  owners,
  languageOptions,
  tags,
  showOwnerAvatars,
  searchRef,
  onManageTags,
  onClearAll,
  resultsSlot,
  children,
}: StarFiltersProps) {
  const internalSearchRef = useRef<HTMLInputElement>(null);
  const effectiveSearchRef = searchRef ?? internalSearchRef;

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditableElement(event.target) &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        event.preventDefault();
        effectiveSearchRef.current?.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [effectiveSearchRef]);

  const activeChips = buildActiveChips(filters, tags, updateFilters);

  const hasAnyFilter =
    activeChips.length > 0 || filters.search.trim().length > 0;

  return (
    <div className="border-border bg-background/95 sticky top-0 z-20 -mx-4 flex flex-col gap-2.5 border-y px-4 py-2.5 backdrop-blur-sm sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <form
          className="min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            focusResults();
          }}
        >
          <InputGroup className="bg-background h-8">
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Search"
              enterKeyHint="search"
              id="star-search"
              onChange={(event) => {
                updateFilters({ search: event.target.value });
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.currentTarget.blur();
                }
              }}
              placeholder="Search by name, owner, or description…"
              ref={effectiveSearchRef}
              type="search"
              value={filters.search}
            />
            <InputGroupAddon align="inline-end" className="hidden sm:flex">
              <kbd className="border-border bg-muted text-muted-foreground inline-flex h-5 min-w-5 items-center justify-center rounded border px-1 font-sans text-xs font-medium">
                /
              </kbd>
            </InputGroupAddon>
          </InputGroup>
        </form>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <OwnerFilter
            onValueChange={(ownerLogin) => {
              updateFilters({ ownerLogin });
            }}
            options={owners}
            showAvatars={showOwnerAvatars}
            value={filters.ownerLogin}
          />

          <LanguageFilter
            onValueChange={(languages) => {
              updateFilters({ languages });
            }}
            options={languageOptions}
            value={filters.languages}
          />

          <TagFilter
            onValueChange={(tagFilter) => {
              updateFilters({ tagFilter });
            }}
            options={tags}
            value={filters.tagFilter}
          />

          <AttributeFilters
            onValueChange={(attributeFilters) => {
              updateFilters({ attributeFilters });
            }}
            value={filters.attributeFilters}
          />

          {onManageTags && (
            <>
              <Separator
                className="mx-0.5 hidden h-5 sm:block"
                orientation="vertical"
              />
              <Button
                className="gap-1.5 font-normal"
                onClick={onManageTags}
                size="sm"
                type="button"
                variant="outline"
              >
                <TagsIcon
                  aria-hidden="true"
                  className="text-muted-foreground size-3.5"
                />
                Manage tags
              </Button>
            </>
          )}
        </div>
      </div>

      {(activeChips.length > 0 || resultsSlot) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {activeChips.length > 0 ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {activeChips.map((chip) => (
                <span
                  className="border-border bg-muted/60 text-foreground inline-flex max-w-full items-center gap-1 rounded-md border py-0.5 pr-1 pl-2 text-xs"
                  key={chip.key}
                >
                  {chip.language && <LanguageIcon language={chip.language} />}
                  {chip.prefix && (
                    <span className="text-muted-foreground">{chip.prefix}</span>
                  )}
                  <span className="truncate font-medium">{chip.label}</span>
                  <button
                    aria-label={`Remove ${chip.prefix ? `${chip.prefix} ` : ""}${chip.label}`}
                    className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-4 items-center justify-center rounded-sm outline-none focus-visible:ring-2"
                    onClick={() => {
                      chip.onRemove();
                    }}
                    type="button"
                  >
                    <XIcon aria-hidden="true" className="size-3" />
                  </button>
                </span>
              ))}
              {hasAnyFilter && (
                <Button
                  className="text-muted-foreground hover:text-foreground h-6 px-1.5 text-xs"
                  onClick={() => {
                    if (onClearAll) {
                      onClearAll();
                    } else {
                      updateFilters(initialStarListFilters);
                    }
                  }}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  Clear all
                </Button>
              )}
            </div>
          ) : null}

          {resultsSlot && (
            <div className="ml-auto flex flex-wrap items-center gap-3">
              {resultsSlot}
            </div>
          )}
        </div>
      )}

      {children}
    </div>
  );
}

export function ClearFilters({ onClear }: { onClear: () => void }) {
  return (
    <Button onClick={onClear} size="sm" type="button" variant="outline">
      <FilterXIcon aria-hidden="true" data-icon="inline-start" />
      Clear filters
    </Button>
  );
}

export function EmptyStarList({ onClear }: { onClear?: () => void }) {
  return (
    <Empty className="border-border bg-card border py-10">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>
          {onClear ? "No matching repositories" : "No starred repositories yet"}
        </EmptyTitle>
        <EmptyDescription>
          {onClear
            ? "Try a different search, owner, language, tag, or repository attribute filter."
            : "Sync your GitHub stars to populate your personal index."}
        </EmptyDescription>
      </EmptyHeader>
      {onClear && (
        <EmptyContent>
          <ClearFilters onClear={onClear} />
        </EmptyContent>
      )}
    </Empty>
  );
}
