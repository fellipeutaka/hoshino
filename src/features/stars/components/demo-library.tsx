import { useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { ItemGroup } from "#/components/ui/item.tsx";
import {
  demoOwners,
  demoLanguages,
  exampleTags,
  filterDemoRepositories,
} from "#/features/stars/lib/demo-repositories.ts";
import { initialStarListFilters } from "#/features/stars/lib/star-list-filters.ts";

import { ClearFilters, EmptyStarList, StarFilters } from "./star-filters.tsx";
import { RepositoryItem } from "./star-repository-card.tsx";

function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus();
}

export function DemoLibrary({ onLeave }: { onLeave: () => void }) {
  const [filters, setFilters] = useState(initialStarListFilters);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLParagraphElement>(null);
  const matches = filterDemoRepositories(filters);

  function clearFilters() {
    setFilters(initialStarListFilters);
    search.current?.focus();
  }

  return (
    <section aria-labelledby="demo-heading" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          className="focus-visible:ring-ring rounded-sm text-xl font-semibold tracking-tight focus-visible:ring-2 sm:text-2xl"
          id="demo-heading"
          ref={focusHeading}
          tabIndex={-1}
        >
          Demo library
        </h2>
        <Button onClick={onLeave} type="button" variant="outline">
          Leave demo
        </Button>
      </div>
      <p className="max-w-prose text-sm">
        Explore public repositories from GitHub, reviewed on December 28, 2026.
        These example tags are read-only. Your filters disappear when you leave.
      </p>
      <StarFilters
        searchRef={search}
        filters={filters}
        updateFilters={(patch) => {
          setFilters((current) => ({ ...current, ...patch }));
        }}
        owners={demoOwners}
        languageOptions={demoLanguages}
        tags={exampleTags}
        showOwnerAvatars={false}
        focusResults={() => {
          results.current?.focus({ preventScroll: true });
          results.current?.scrollIntoView({ behavior: "instant" });
        }}
      />
      {filters.attributeFilters.isSponsorable !== undefined && (
        <p className="text-muted-foreground text-sm">
          Sponsorship eligibility is unknown for python/cpython in this
          snapshot. Both Only and Exclude leave it out.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          aria-live="polite"
          className="text-muted-foreground focus-visible:ring-ring scroll-mt-4 rounded-sm text-sm tabular-nums focus-visible:ring-2"
          ref={results}
          tabIndex={-1}
        >
          {matches.length}{" "}
          {matches.length === 1 ? "repository" : "repositories"}
        </p>
        {matches.length > 0 && <ClearFilters onClear={clearFilters} />}
      </div>
      {matches.length === 0 ? (
        <EmptyStarList onClear={clearFilters} />
      ) : (
        <ItemGroup aria-label="Demo repositories">
          {matches.map(({ fullName, description, language, tags }) => (
            <RepositoryItem
              key={fullName}
              fullName={fullName}
              htmlUrl={`https://github.com/${fullName}`}
              description={description}
              language={language}
            >
              <div className="flex flex-wrap gap-2">
                {tags.map((tag) => (
                  <span
                    className="bg-muted rounded-md px-2 py-1 text-xs"
                    key={tag.id}
                  >
                    {tag.name}
                  </span>
                ))}
              </div>
            </RepositoryItem>
          ))}
        </ItemGroup>
      )}
    </section>
  );
}
