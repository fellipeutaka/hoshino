import { CircleAlertIcon, PlusIcon, XIcon } from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "#/components/ui/combobox.tsx";
import { useComboboxAnchor } from "#/hooks/use-combobox-anchor.ts";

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
  const anchor = useComboboxAnchor();
  const assignedTagIds = new Set(assignedTags.map((tag) => tag.id));

  const unassignedTags = (availableTags ?? []).filter(
    (tag) => !assignedTagIds.has(tag.id)
  );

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
            className="bg-muted text-foreground inline-flex max-w-full items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-medium wrap-anywhere"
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

      {availableTags?.length === 0 && (
        <Button
          className="self-start"
          disabled={isPending}
          onClick={onCreateTag}
          size="sm"
          type="button"
          variant="outline"
        >
          <PlusIcon aria-hidden="true" data-icon="inline-start" />
          Create your first tag
        </Button>
      )}
      {availableTags && availableTags.length > 0 && (
        <Combobox<RepositoryTag>
          autoHighlight
          disabled={isPending || unassignedTags.length === 0}
          items={unassignedTags}
          itemToStringLabel={(tag) => tag.name}
          itemToStringValue={(tag) => tag.id}
          onValueChange={(tag) => {
            if (tag) {
              void onAssign(tag.id);
            }
          }}
          value={null}
        >
          <ComboboxInput
            groupRef={anchor}
            aria-label={`Add tag to ${repositoryName}`}
            className="w-full sm:max-w-64"
            id={`repository-tags-${githubRepoId}`}
            placeholder={
              unassignedTags.length ? "Add a tag…" : "All tags assigned"
            }
          />
          <ComboboxContent anchor={anchor}>
            <ComboboxList>
              {(tag: RepositoryTag) => (
                <ComboboxItem key={tag.id} value={tag}>
                  <span className="truncate">{tag.name}</span>
                </ComboboxItem>
              )}
            </ComboboxList>
            <ComboboxEmpty>No tags match that search.</ComboboxEmpty>
          </ComboboxContent>
        </Combobox>
      )}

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
