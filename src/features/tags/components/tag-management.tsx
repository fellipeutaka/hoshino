import {
  CircleAlertIcon,
  LoaderCircleIcon,
  PlusIcon,
  SaveIcon,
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
  const [editedNames, setEditedNames] = useState<Record<string, string>>({});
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
    const name = editedNames[tag.id] ?? tag.name;

    void runAction(
      `rename:${tag.id}`,
      async () => {
        await onRename(tag.id, name);
      },
      () => {
        setEditedNames((currentNames) => ({
          ...currentNames,
          [tag.id]: name.trim(),
        }));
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
        setEditedNames((currentNames) =>
          Object.fromEntries(
            Object.entries(currentNames).filter(
              ([currentTagId]) => currentTagId !== tag.id
            )
          )
        );
      }
    );
  }

  const isBusy = pendingAction !== null;

  return (
    <fieldset className="border-border/70 flex min-w-0 flex-col gap-3 rounded-lg border p-4 md:col-span-2">
      <legend className="px-1 text-sm font-medium">Manage your tags</legend>
      <p className="text-muted-foreground text-xs">
        Create private labels for the starred repositories you want to organize.
      </p>

      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={handleCreate}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <label className="text-xs font-medium" htmlFor="new-user-tag">
            New tag
          </label>
          <Input
            ref={newTagInputRef}
            id="new-user-tag"
            maxLength={50}
            onChange={(event) => {
              setNewTagName(event.target.value);
            }}
            placeholder="e.g. Want to try"
            value={newTagName}
          />
        </div>
        <Button disabled={isBusy} size="sm" type="submit" variant="outline">
          <PlusIcon aria-hidden="true" data-icon="inline-start" />
          Add tag
        </Button>
      </form>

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
        <p className="text-muted-foreground text-sm">
          No tags yet. Create your first tag.
        </p>
      )}

      {tags.length > 0 && (
        <ul aria-label="Your tags" className="flex flex-col gap-2">
          {tags.map((tag) => {
            const tagInputId = `user-tag-${tag.id}`;
            const isRenamePending = pendingAction === `rename:${tag.id}`;
            const isDeletePending = pendingAction === `delete:${tag.id}`;

            return (
              <li key={tag.id}>
                <form
                  className="flex flex-col gap-2 sm:flex-row sm:items-end"
                  onSubmit={(event) => {
                    handleRename(event, tag);
                  }}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <label className="sr-only" htmlFor={tagInputId}>
                      Rename {tag.name}
                    </label>
                    <Input
                      id={tagInputId}
                      maxLength={50}
                      onChange={(event) => {
                        setEditedNames((currentNames) => ({
                          ...currentNames,
                          [tag.id]: event.target.value,
                        }));
                      }}
                      value={editedNames[tag.id] ?? tag.name}
                    />
                  </div>
                  <Button
                    disabled={isBusy}
                    size="sm"
                    type="submit"
                    variant="outline"
                  >
                    <SaveIcon aria-hidden="true" data-icon="inline-start" />
                    {isRenamePending ? "Saving…" : "Save"}
                  </Button>
                  <Button
                    aria-label={`Delete ${tag.name}`}
                    disabled={isBusy}
                    onClick={() => {
                      handleDelete(tag);
                    }}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    <Trash2Icon aria-hidden="true" data-icon="inline-start" />
                    {isDeletePending ? "Deleting…" : "Delete"}
                  </Button>
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}
