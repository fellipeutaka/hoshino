import { useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { ItemGroup } from "#/components/ui/item.tsx";
import {
  demoLanguages,
  demoOwners,
  demoReviewedOn,
  exampleTags,
  filterDemoRepositories,
  unknownSponsorshipRepos,
} from "#/features/stars/lib/demo-repositories.ts";
import { initialStarListFilters } from "#/features/stars/lib/star-list-filters.ts";

import { ResultsBar, useResultsFocus } from "./results-bar.tsx";
import { ClearFilters, EmptyStarList, StarFilters } from "./star-filters.tsx";
import { RepositoryItem } from "./star-repository-card.tsx";

function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus();
}

export function DemoLibrary({ onLeave }: { onLeave: () => void }) {
  const [filters, setFilters] = useState(initialStarListFilters);
  const search = useRef<HTMLInputElement>(null);
  const { resultsRef, focusResults } = useResultsFocus();
  const matches = filterDemoRepositories(filters);

  function clearFilters() {
    setFilters(initialStarListFilters);
    search.current?.focus();
  }

  return (
    <section aria-labelledby="demo-heading" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2
            className="focus-visible:ring-ring rounded-sm text-xl font-semibold tracking-tight focus-visible:ring-2 sm:text-2xl"
            id="demo-heading"
            ref={focusHeading}
            tabIndex={-1}
          >
            Demo library
          </h2>
          <p className="text-muted-foreground max-w-prose text-sm">
            Explore public repositories from GitHub, reviewed on{" "}
            {demoReviewedOn}. These example tags are read-only. Your filters
            disappear when you leave.
          </p>
        </div>
        <Button onClick={onLeave} size="sm" type="button" variant="outline">
          Leave demo
        </Button>
      </div>

      <StarFilters
        filters={filters}
        focusResults={focusResults}
        languageOptions={demoLanguages}
        onClearAll={clearFilters}
        owners={demoOwners}
        resultsSlot={
          <ResultsBar
            resultsRef={resultsRef}
            summary={`${matches.length} ${matches.length === 1 ? "repository" : "repositories"}`}
          >
            {matches.length > 0 && <ClearFilters onClear={clearFilters} />}
          </ResultsBar>
        }
        searchRef={search}
        showOwnerAvatars={false}
        tags={exampleTags}
        updateFilters={(patch) => {
          setFilters((current) => ({ ...current, ...patch }));
        }}
      />

      {filters.attributeFilters.isSponsorable !== undefined &&
        unknownSponsorshipRepos.length > 0 && (
          <p className="text-muted-foreground text-xs">
            Sponsorship eligibility is unknown for{" "}
            {unknownSponsorshipRepos.join(", ")} in this snapshot. Both Only and
            Exclude leave {unknownSponsorshipRepos.length === 1 ? "it" : "them"}{" "}
            out.
          </p>
        )}

      {matches.length === 0 ? (
        <EmptyStarList onClear={clearFilters} />
      ) : (
        <ItemGroup
          aria-label="Demo repositories"
          className="border-border bg-card divide-border gap-0 divide-y overflow-hidden rounded-xl border"
        >
          {matches.map(({ fullName, description, language, tags }) => (
            <RepositoryItem
              description={description}
              fullName={fullName}
              htmlUrl={`https://github.com/${fullName}`}
              key={fullName}
              language={language}
            >
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <span
                    className="bg-muted text-foreground rounded-md px-2 py-0.5 text-xs font-medium"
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
