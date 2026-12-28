import { RepositoryTagControl } from "./repository-tag-control.tsx";
import type { RepositoryTagControlProps } from "./repository-tag-control.tsx";

export interface StarRepositoryCardProps extends Omit<
  RepositoryTagControlProps,
  "repositoryName"
> {
  fullName: string;
  htmlUrl: string;
  description: string | null;
}

export function StarRepositoryCard({
  fullName,
  htmlUrl,
  description,
  ...tagControlProps
}: StarRepositoryCardProps) {
  return (
    <li className="border-border bg-card flex w-full list-none flex-wrap items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="line-clamp-1 flex w-fit items-center gap-2 text-sm leading-snug font-medium">
          <a
            className="underline-offset-2 hover:underline"
            href={htmlUrl}
            rel="noreferrer"
            target="_blank"
          >
            {fullName}
          </a>
        </div>
        {description && (
          <p className="text-muted-foreground line-clamp-2 text-left text-sm leading-normal font-normal">
            {description}
          </p>
        )}
        <RepositoryTagControl {...tagControlProps} repositoryName={fullName} />
      </div>
    </li>
  );
}
