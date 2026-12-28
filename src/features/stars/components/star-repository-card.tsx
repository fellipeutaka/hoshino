import { StarIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Item, ItemContent, ItemDescription } from "#/components/ui/item.tsx";

import { LanguageIcon } from "./language-icon.tsx";
import { RepositoryTagControl } from "./repository-tag-control.tsx";
import type { RepositoryTagControlProps } from "./repository-tag-control.tsx";

const starCount = new Intl.NumberFormat("en-US");

const repositoryDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export interface StarRepositoryCardProps extends Omit<
  RepositoryTagControlProps,
  "repositoryName"
> {
  fullName: string;
  htmlUrl: string;
  description: string | null;
  stargazersCount: number;
  language: string | null;
  githubCreatedAt: Date | null;
  starredAt: Date;
}

export function StarRepositoryCard({
  fullName,
  htmlUrl,
  description,
  stargazersCount,
  language,
  githubCreatedAt,
  starredAt,
  ...tagControlProps
}: StarRepositoryCardProps) {
  return (
    <RepositoryItem
      fullName={fullName}
      htmlUrl={htmlUrl}
      description={description}
      language={language}
      stargazersCount={stargazersCount}
      githubCreatedAt={githubCreatedAt}
      starredAt={starredAt}
    >
      <RepositoryTagControl {...tagControlProps} repositoryName={fullName} />
    </RepositoryItem>
  );
}

export function RepositoryItem({
  fullName,
  htmlUrl,
  description,
  language,
  stargazersCount,
  githubCreatedAt,
  starredAt,
  children,
}: {
  fullName: string;
  htmlUrl: string;
  description: string | null;
  language: string | null;
  stargazersCount?: number;
  githubCreatedAt?: Date | null;
  starredAt?: Date;
  children: ReactNode;
}) {
  return (
    <Item className="bg-card list-none" render={<li />} variant="outline">
      <ItemContent className="min-w-0">
        <a
          className="focus-visible:ring-ring w-fit max-w-full rounded-sm leading-snug font-medium wrap-anywhere underline-offset-2 hover:underline focus-visible:ring-2"
          href={htmlUrl}
          rel="noreferrer"
          target="_blank"
        >
          {fullName}
        </a>
        {description && (
          <ItemDescription className="wrap-anywhere">
            {description}
          </ItemDescription>
        )}
        <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
          {stargazersCount !== undefined && (
            <span className="inline-flex items-center gap-1">
              <StarIcon aria-hidden="true" className="size-3.5" />
              {starCount.format(stargazersCount)}
              <span className="sr-only">
                {stargazersCount === 1 ? " star" : " stars"}
              </span>
            </span>
          )}
          {language && (
            <span className="inline-flex items-center gap-1">
              <LanguageIcon language={language} />
              {language}
            </span>
          )}
          {githubCreatedAt && (
            <span>
              Created{" "}
              <time dateTime={githubCreatedAt.toISOString()}>
                {repositoryDate.format(githubCreatedAt)}
              </time>
            </span>
          )}
          {starredAt && (
            <span>
              Starred{" "}
              <time dateTime={starredAt.toISOString()}>
                {repositoryDate.format(starredAt)}
              </time>
            </span>
          )}
        </div>
        {children}
      </ItemContent>
    </Item>
  );
}
