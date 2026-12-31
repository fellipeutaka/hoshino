import {
  CircleAlertIcon,
  LoaderCircleIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  TagIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import type { Ref, SubmitEvent } from "react";

import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "#/components/ui/item.tsx";

import type { UserTag } from "../schemas.ts";

export interface TagManagementProps {
  newTagInputRef?: Ref<HTMLInputElement>;
  tags: readonly UserTag[];
  isPending?: boolean;
  error?: Error | null;
  onCreate: (name: string) => Promise<void>;
  onRename: (tagId: string, name: string) => Promise<void>;
  onDelete: (tagId: string) => Promise<void>;
}

interface TagRowProps {
  tag: UserTag;
  isBusy: boolean;
  isEditing: boolean;
  isConfirmingDelete: boolean;
  isRenamePending: boolean;
  isDeletePending: boolean;
  editingValue: string;
  onEditingValueChange: (value: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (event: SubmitEvent<HTMLFormElement>) => void;
  onStartDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

function TagRow({
  tag,
  isBusy,
  isEditing,
  isConfirmingDelete,
  isRenamePending,
  isDeletePending,
  editingValue,
  onEditingValueChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onStartDelete,
  onCancelDelete,
  onConfirmDelete,
}: TagRowProps) {
  if (isEditing) {
    return (
      <li className="flex min-h-10 items-center justify-between gap-2 px-3 py-1.5">
        <form
          className="flex min-w-0 flex-1 items-center gap-1.5"
          onSubmit={onSaveEdit}
        >
          <label className="sr-only" htmlFor={`user-tag-${tag.id}`}>
            Rename {tag.name}
          </label>
          <Input
            autoFocus
            className="h-7 min-w-0 flex-1 text-sm"
            id={`user-tag-${tag.id}`}
            maxLength={50}
            onChange={(event) => {
              onEditingValueChange(event.target.value);
            }}
            value={editingValue}
          />
          <Button disabled={isBusy} size="xs" type="submit">
            {isRenamePending ? "Saving…" : "Save"}
          </Button>
          <Button
            disabled={isBusy}
            onClick={onCancelEdit}
            size="xs"
            type="button"
            variant="outline"
          >
            Cancel
          </Button>
        </form>
      </li>
    );
  }

  if (isConfirmingDelete) {
    return (
      <li className="flex min-h-10 items-center justify-between gap-2 px-3 py-1.5">
        <span className="truncate text-xs font-medium">
          Delete “{tag.name}”?
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            disabled={isBusy}
            onClick={onConfirmDelete}
            size="xs"
            type="button"
            variant="destructive"
          >
            {isDeletePending ? "Deleting…" : "Confirm delete"}
          </Button>
          <Button
            disabled={isBusy}
            onClick={onCancelDelete}
            size="xs"
            type="button"
            variant="outline"
          >
            Cancel
          </Button>
        </div>
      </li>
    );
  }

  return (
    <li className="flex min-h-10 items-center justify-between gap-2 px-3 py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <TagIcon
          aria-hidden="true"
          className="text-muted-foreground size-3.5 shrink-0"
        />
        <span className="truncate text-sm font-medium">{tag.name}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          aria-label={`Rename ${tag.name}`}
          disabled={isBusy}
          onClick={onStartEdit}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <PencilIcon aria-hidden="true" />
        </Button>
        <Button
          aria-label={`Delete ${tag.name}`}
          className="text-muted-foreground hover:text-destructive"
          disabled={isBusy}
          onClick={onStartDelete}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <Trash2Icon aria-hidden="true" />
        </Button>
      </div>
    </li>
  );
}

export function TagManagement({
  newTagInputRef,
  tags,
  isPending = false,
  error = null,
  onCreate,
  onRename,
  onDelete,
}: TagManagementProps) {
  const [newTagName, setNewTagName] = useState("");
  const [filterQuery, setFilterQuery] = useState("");
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function runAction(
    actionId: string,
    action: () => Promise<void>,
    onSuccess: () => void
  ) {
    setPendingAction(actionId);
    setActionError(null);

    try {
      await action();
      onSuccess();
    } catch (caughtError) {
      setActionError(
        caughtError instanceof Error
          ? caughtError.message
          : "The tag action could not be completed."
      );
    }

    setPendingAction(null);
  }

  function handleCreate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void runAction(
      "create",
      async () => {
        await onCreate(newTagName);
      },
      () => {
        setNewTagName("");
      }
    );
  }

  function handleRename(event: SubmitEvent<HTMLFormElement>, tag: UserTag) {
    event.preventDefault();
    void runAction(
      `rename:${tag.id}`,
      async () => {
        await onRename(tag.id, editingValue);
      },
      () => {
        setEditingTagId(null);
        setEditingValue("");
      }
    );
  }

  function handleDelete(tag: UserTag) {
    void runAction(
      `delete:${tag.id}`,
      async () => {
        await onDelete(tag.id);
      },
      () => {
        setConfirmDeleteId(null);
      }
    );
  }

  const isBusy = pendingAction !== null;
  const normalizedFilter = filterQuery.trim().toLowerCase();

  const visibleTags = normalizedFilter
    ? tags.filter((tag) => tag.name.toLowerCase().includes(normalizedFilter))
    : tags;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <form className="flex items-center gap-2" onSubmit={handleCreate}>
        <label className="sr-only" htmlFor="new-user-tag">
          New tag
        </label>
        <Input
          className="h-8 flex-1 text-sm"
          id="new-user-tag"
          maxLength={50}
          onChange={(event) => {
            setNewTagName(event.target.value);
          }}
          placeholder="New tag name (e.g. Want to try)"
          ref={newTagInputRef}
          value={newTagName}
        />
        <Button disabled={isBusy} size="sm" type="submit">
          <PlusIcon aria-hidden="true" data-icon="inline-start" />
          Add tag
        </Button>
      </form>

      {tags.length > 0 && (
        <div className="relative">
          <SearchIcon
            aria-hidden="true"
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
          />
          <Input
            aria-label="Filter tags"
            className="h-8 pl-8 text-xs"
            onChange={(event) => {
              setFilterQuery(event.target.value);
            }}
            placeholder={`Filter ${tags.length} ${tags.length === 1 ? "tag" : "tags"}…`}
            value={filterQuery}
          />
        </div>
      )}

      {isPending && (
        <Item aria-busy="true" aria-live="polite" variant="muted">
          <ItemMedia variant="icon">
            <LoaderCircleIcon aria-hidden="true" className="animate-spin" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Loading tags…</ItemTitle>
            <ItemDescription>Preparing your private tag list.</ItemDescription>
          </ItemContent>
        </Item>
      )}

      {error && (
        <Item role="alert" variant="outline">
          <ItemMedia variant="icon">
            <CircleAlertIcon aria-hidden="true" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>We could not load your tags.</ItemTitle>
            <ItemDescription>{error.message}</ItemDescription>
          </ItemContent>
        </Item>
      )}

      {actionError && (
        <Item role="alert" variant="outline">
          <ItemMedia variant="icon">
            <CircleAlertIcon aria-hidden="true" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Tag action failed.</ItemTitle>
            <ItemDescription>{actionError}</ItemDescription>
          </ItemContent>
        </Item>
      )}

      {!isPending && !error && tags.length === 0 && (
        <p className="text-muted-foreground py-6 text-center text-sm">
          No tags yet. Create your first tag.
        </p>
      )}

      {tags.length > 0 && visibleTags.length === 0 && (
        <p className="text-muted-foreground py-6 text-center text-sm">
          No tags match that filter.
        </p>
      )}

      {visibleTags.length > 0 && (
        <ul
          aria-label="Your tags"
          className="border-border divide-border max-h-72 divide-y overflow-y-auto overscroll-contain rounded-lg border"
        >
          {visibleTags.map((tag) => (
            <TagRow
              editingValue={editingValue}
              isBusy={isBusy}
              isConfirmingDelete={confirmDeleteId === tag.id}
              isDeletePending={pendingAction === `delete:${tag.id}`}
              isEditing={editingTagId === tag.id}
              isRenamePending={pendingAction === `rename:${tag.id}`}
              key={tag.id}
              onCancelDelete={() => {
                setConfirmDeleteId(null);
              }}
              onCancelEdit={() => {
                setEditingTagId(null);
                setEditingValue("");
              }}
              onConfirmDelete={() => {
                handleDelete(tag);
              }}
              onEditingValueChange={setEditingValue}
              onSaveEdit={(event) => {
                handleRename(event, tag);
              }}
              onStartDelete={() => {
                setEditingTagId(null);
                setConfirmDeleteId(tag.id);
              }}
              onStartEdit={() => {
                setConfirmDeleteId(null);
                setEditingTagId(tag.id);
                setEditingValue(tag.name);
              }}
              tag={tag}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
