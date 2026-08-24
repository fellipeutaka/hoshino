import { RepositoryTagControl } from "./repository-tag-control.tsx";
import type { RepositoryTag } from "./repository-tag-control.tsx";

export interface StarRepositoryCardProps {
  githubRepoId: number;
  fullName: string;
  htmlUrl: string;
  description: string | null;
  assignedTags: readonly RepositoryTag[];
  availableTags: readonly RepositoryTag[];
  isPending?: boolean;
  error?: Error | null;
  onAssign: (tagId: string) => Promise<void>;
  onRemove: (tagId: string) => Promise<void>;
}

export function StarRepositoryCard({
  githubRepoId,
  fullName,
  htmlUrl,
  description,
  assignedTags,
  availableTags,
  isPending = false,
  error = null,
  onAssign,
  onRemove,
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
        <RepositoryTagControl
          assignedTags={assignedTags}
          availableTags={availableTags}
          error={error}
          githubRepoId={githubRepoId}
          isPending={isPending}
          onAssign={onAssign}
          onRemove={onRemove}
          repositoryName={fullName}
        />
      </div>
    </li>
  );
}
