import { CircleAlertIcon, XIcon } from "lucide-react";
import type { ChangeEvent } from "react";

import { Button } from "#/components/ui/button.tsx";

export interface RepositoryTag {
  id: string;
  name: string;
}

export interface RepositoryTagControlProps {
  githubRepoId: number;
  repositoryName: string;
  availableTags: readonly RepositoryTag[];
  assignedTags: readonly RepositoryTag[];
  isPending?: boolean;
  error?: Error | null;
  onAssign: (tagId: string) => Promise<void>;
  onRemove: (tagId: string) => Promise<void>;
}

export function RepositoryTagControl({
  githubRepoId,
  repositoryName,
  availableTags,
  assignedTags,
  isPending = false,
  error = null,
  onAssign,
  onRemove,
}: RepositoryTagControlProps) {
  const assignedTagIds = new Set(assignedTags.map((tag) => tag.id));

  const unassignedTags = availableTags.filter(
    (tag) => !assignedTagIds.has(tag.id)
  );

  const tagSelectId = `repository-tags-${githubRepoId}`;
  let emptyOptionLabel = "Add a tag…";

  if (availableTags.length === 0) {
    emptyOptionLabel = "Create a tag above first";
  } else if (unassignedTags.length === 0) {
    emptyOptionLabel = "All tags assigned";
  }

  function handleAssign(event: ChangeEvent<HTMLSelectElement>) {
    const tagId = event.currentTarget.value;

    if (tagId) {
      void onAssign(tagId);
    }
  }

  return (
    <div
      aria-label={`Tags for ${repositoryName}`}
      className="mt-2 flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground text-xs font-medium">Tags</span>
        {assignedTags.length === 0 && (
          <span className="text-muted-foreground text-xs">None assigned</span>
        )}
        {assignedTags.map((tag) => (
          <span
            className="bg-muted text-foreground inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-medium"
            key={tag.id}
          >
            {tag.name}
            <Button
              aria-label={`Remove ${tag.name} from ${repositoryName}`}
              disabled={isPending}
              onClick={() => {
                void onRemove(tag.id);
              }}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <XIcon aria-hidden="true" />
            </Button>
          </span>
        ))}
      </div>

      <label className="sr-only" htmlFor={tagSelectId}>
        Add tag to {repositoryName}
      </label>
      <select
        aria-label={`Add tag to ${repositoryName}`}
        className="border-input bg-background text-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-8 w-full min-w-0 rounded-lg border px-2 text-sm outline-none focus-visible:ring-3 sm:max-w-64"
        disabled={isPending || unassignedTags.length === 0}
        id={tagSelectId}
        onChange={handleAssign}
        value=""
      >
        <option value="">{emptyOptionLabel}</option>
        {unassignedTags.map((tag) => (
          <option key={tag.id} value={tag.id}>
            {tag.name}
          </option>
        ))}
      </select>

      {error && (
        <p
          className="text-destructive flex items-center gap-1 text-xs"
          role="alert"
        >
          <CircleAlertIcon aria-hidden="true" className="size-3.5" />
          {error.message}
        </p>
      )}
    </div>
  );
}
