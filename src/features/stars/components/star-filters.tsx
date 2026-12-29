import { FilterXIcon, SearchIcon, SearchXIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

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
import type { StarListFilters } from "#/features/stars/lib/star-list-filters.ts";
import type { UserTag } from "#/features/tags/schemas.ts";

import { AttributeFilters } from "./attribute-filters.tsx";
import { LanguageFilter } from "./language-filter.tsx";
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
  searchRef?: Ref<HTMLInputElement>;
  children?: ReactNode;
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
  children,
}: StarFiltersProps) {
  return (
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
              ref={searchRef}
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
          showAvatars={showOwnerAvatars}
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
          options={tags}
          value={filters.tagFilter}
        />

        {children}
      </div>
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
