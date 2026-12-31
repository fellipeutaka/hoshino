import { StarIcon } from "lucide-react";
import type { ReactNode } from "react";

import { LanguageIcon } from "./language-icon.tsx";
import { RepositoryTagControl } from "./repository-tag-control.tsx";
import type { RepositoryTagControlProps } from "./repository-tag-control.tsx";

const starCount = new Intl.NumberFormat("en-US");

const repositoryDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

interface RepositoryPresentation {
  fullName: string;
  htmlUrl: string;
  description: string | null;
  language: string | null;
  stargazersCount?: number;
  githubCreatedAt?: Date | null;
  starredAt?: Date;
}

export type StarRepositoryCardProps = Required<RepositoryPresentation> &
  Omit<RepositoryTagControlProps, "repositoryName">;

function splitFullName(fullName: string): [string | null, string] {
  const slashIndex = fullName.indexOf("/");

  if (slashIndex === -1) {
    return [null, fullName];
  }

  return [fullName.slice(0, slashIndex), fullName.slice(slashIndex + 1)];
}

export function StarRepositoryCard(props: StarRepositoryCardProps) {
  return (
    <RepositoryItem {...props}>
      <RepositoryTagControl {...props} repositoryName={props.fullName} />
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
}: RepositoryPresentation & { children?: ReactNode }) {
  const [owner, repo] = splitFullName(fullName);

  return (
    <li className="hover:bg-muted/30 flex list-none flex-col gap-1.5 px-4 py-3.5 transition-colors duration-150">
      <div className="flex items-start justify-between gap-3">
        <a
          className="focus-visible:ring-ring min-w-0 rounded-sm text-sm leading-snug wrap-anywhere underline-offset-4 hover:underline focus-visible:ring-2"
          href={htmlUrl}
          rel="noreferrer"
          target="_blank"
        >
          {owner ? (
            <>
              <span className="text-muted-foreground font-normal">
                {owner}
                <span className="mx-0.5">/</span>
              </span>
              <span className="text-foreground font-semibold">{repo}</span>
            </>
          ) : (
            <span className="text-foreground font-semibold">{repo}</span>
          )}
        </a>
        {stargazersCount !== undefined && (
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 pt-0.5 text-xs tabular-nums">
            <StarIcon aria-hidden="true" className="size-3.5" />
            {starCount.format(stargazersCount)}
            <span className="sr-only">
              {stargazersCount === 1 ? " star" : " stars"}
            </span>
          </span>
        )}
      </div>

      {description && (
        <p className="text-muted-foreground line-clamp-2 text-sm leading-normal wrap-anywhere">
          {description}
        </p>
      )}

      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs tabular-nums">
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
      </div>
    </li>
  );
}
