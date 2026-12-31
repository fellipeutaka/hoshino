import { CircleAlertIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";

export interface RepositoryTag {
  id: string;
  name: string;
}

export interface RepositoryTagControlProps {
  githubRepoId: number;
  repositoryName: string;
  availableTags: readonly RepositoryTag[] | undefined;
  assignedTags: readonly RepositoryTag[];
  isPending?: boolean;
  error?: Error | null;
  onCreateTag: () => void;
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
  onCreateTag,
  onAssign,
  onRemove,
}: RepositoryTagControlProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const assignedTagIds = new Set(assignedTags.map((tag) => tag.id));

  const unassignedTags = (availableTags ?? []).filter(
    (tag) => !assignedTagIds.has(tag.id)
  );

  const normalizedQuery = query.trim().toLowerCase();

  const filteredUnassignedTags = normalizedQuery
    ? unassignedTags.filter((tag) =>
        tag.name.toLowerCase().includes(normalizedQuery)
      )
    : unassignedTags;

  return (
    <div
      aria-label={`Tags for ${repositoryName}`}
      className="flex flex-col items-end gap-1"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {assignedTags.map((tag) => (
          <span
            className="bg-muted text-foreground inline-flex max-w-full items-center gap-0.5 rounded-md py-0.5 pr-1 pl-2 text-xs font-medium wrap-anywhere"
            key={tag.id}
          >
            {tag.name}
            <button
              aria-label={`Remove ${tag.name} from ${repositoryName}`}
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-4 items-center justify-center rounded-sm outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50"
              disabled={isPending}
              onClick={() => {
                void onRemove(tag.id);
              }}
              type="button"
            >
              <XIcon aria-hidden="true" className="size-3" />
            </button>
          </span>
        ))}

        {availableTags?.length === 0 && (
          <Button
            className="border-border text-muted-foreground hover:text-foreground h-6 gap-1 rounded-md border border-dashed bg-transparent px-2 text-xs font-normal"
            disabled={isPending}
            onClick={onCreateTag}
            size="xs"
            type="button"
            variant="ghost"
          >
            <PlusIcon aria-hidden="true" className="size-3" />
            Create your first tag
          </Button>
        )}

        {availableTags && availableTags.length > 0 && (
          <Popover
            onOpenChange={(nextOpen) => {
              setOpen(nextOpen);

              if (!nextOpen) {
                setQuery("");
              }
            }}
            open={open}
          >
            <PopoverTrigger
              render={
                <Button
                  aria-label={`Add tag to ${repositoryName}`}
                  className="border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground h-6 gap-1 rounded-md border border-dashed bg-transparent px-2 text-xs font-normal"
                  disabled={isPending || unassignedTags.length === 0}
                  id={`repository-tags-${githubRepoId}`}
                  size="xs"
                  type="button"
                  variant="ghost"
                />
              }
            >
              <PlusIcon aria-hidden="true" className="size-3" />
              {unassignedTags.length > 0 ? "Tag" : "All tagged"}
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-2">
              <div className="relative">
                <SearchIcon
                  aria-hidden="true"
                  className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
                />
                <Input
                  aria-label={`Filter tags for ${repositoryName}`}
                  className="h-8 pl-8 text-xs"
                  onChange={(event) => {
                    setQuery(event.target.value);
                  }}
                  placeholder="Add a tag…"
                  value={query}
                />
              </div>
              {filteredUnassignedTags.length === 0 ? (
                <p className="text-muted-foreground py-3 text-center text-xs">
                  No tags match that search.
                </p>
              ) : (
                <ul
                  aria-label={`Available tags for ${repositoryName}`}
                  className="mt-1.5 max-h-48 overflow-y-auto overscroll-contain"
                >
                  {filteredUnassignedTags.map((tag) => (
                    <li key={tag.id}>
                      <button
                        className="hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground touch:min-h-11 flex w-full cursor-default items-center rounded-md px-2 py-1.5 text-left text-sm outline-none select-none"
                        onClick={() => {
                          setOpen(false);
                          setQuery("");
                          void onAssign(tag.id);
                        }}
                        type="button"
                      >
                        <span className="truncate">{tag.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </PopoverContent>
          </Popover>
        )}
      </div>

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
