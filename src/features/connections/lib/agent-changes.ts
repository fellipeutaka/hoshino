import { isNotFound } from "#/features/connections/queries.ts";
import type { AgentChange } from "#/features/connections/queries.ts";
import type { client } from "#/lib/orpc.ts";

type UndoResult = Awaited<ReturnType<typeof client.connections.undo>>;

const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

const repositories = (count: number) =>
  counted(count, "repository", "repositories");

export const assignments = (count: number) =>
  counted(count, "tag assignment", "tag assignments");

export const shownNames = 5;

/** A short heading already names every affected repository and tag. */
export function hasMoreDetails({
  operation,
  repositories: { count },
  tags,
}: AgentChange) {
  return (
    count > 1 ||
    (count === 1 && (operation === "rename_tag" || tags.length > shownNames))
  );
}

/** Name a few tags and count the rest, because a batch can have hundreds. */
export function nameTags(names: string[]) {
  const shown = names.slice(0, shownNames).map((name) => `“${name}”`);
  const more = names.length - shown.length;

  return [
    shown.join(", "),
    ...(more ? [counted(more, "more tag", "more tags")] : []),
  ].join(" and ");
}

export function describeChange({
  operation,
  repositories: { count, example },
  tags,
}: AgentChange) {
  const names = nameTags(tags.map(({ name }) => name));
  const where = count === 1 && example ? example : repositories(count);

  switch (operation) {
    case "create_tag": {
      return `Created tag ${names}`;
    }

    case "assign_tags": {
      return `Added ${names} to ${where}`;
    }

    case "unassign_tags": {
      return `Removed ${names} from ${where}`;
    }

    case "rename_tag": {
      return tags
        .map(
          ({ name, previousName }) =>
            `Renamed tag “${previousName}” to “${name}”`
        )
        .join(", ");
    }

    case "delete_tag": {
      return `Deleted tag ${names}${count === 0 ? "" : `, which was on ${where}`}`;
    }

    default: {
      return operation satisfies never;
    }
  }
}

const editedSince = (count: number) =>
  `${count === 1 ? "was" : "were"} edited after the agent’s change.`;

/** Say why undo left some assignments of a change as they were. */
export function describeSkipped({ operation }: AgentChange) {
  // Nobody can edit the assignments of a tag that does not exist.
  return operation === "delete_tag"
    ? "repository no longer in Hoshino"
    : "edited later";
}

function describeRestored(name: string, reversed: number, skipped: number) {
  const place =
    reversed === 0 ? "in your library" : `on ${repositories(reversed)}`;

  const missing = skipped
    ? ` Skipped ${repositories(skipped)} that Hoshino no longer has.`
    : "";

  return `Undone. “${name}” is back ${place}.${missing}`;
}

/** Say what undo did, or which later work it kept and what to do instead. */
export function describeOutcome(
  { operation, tags: [tag] }: AgentChange,
  result: UndoResult
) {
  const isRename = operation === "rename_tag";

  if (result.status === "undone") {
    const { reversed, skipped } = result;

    if (operation === "delete_tag") {
      return describeRestored(tag.name, reversed, skipped);
    }

    if (reversed + skipped === 0) {
      return isRename
        ? `Undone. The tag is called “${tag.previousName}” again.`
        : "Undone. The tag is no longer in your library.";
    }

    const kept = skipped
      ? ` Skipped ${skipped} that ${editedSince(skipped)}`
      : "";

    return `Undone. Reversed ${assignments(reversed)}.${kept}`;
  }

  switch (result.reason) {
    case "edited": {
      return `Nothing undone. Skipped ${assignments(result.skipped)} that ${editedSince(result.skipped)} You can still change these tags in your library.`;
    }

    case "in_use": {
      return `Not undone, because this tag is on ${repositories(result.repositories)}. That includes inactive ones, which your library does not show. To remove the tag from all of them, delete it in your library.`;
    }

    case "changed": {
      return isRename
        ? "Not undone, because this tag was edited after this rename. You can still rename it in your library."
        : "Not undone, because this tag was edited after the agent created it. You can still delete it in your library.";
    }

    case "deleted": {
      return "Nothing to undo, because this tag was already deleted.";
    }

    case "name_taken": {
      return `Not undone, because another tag is now called “${tag.previousName ?? tag.name}”. Rename or delete that tag in your library, then undo this again.`;
    }

    default: {
      return result satisfies never;
    }
  }
}

export function describeUndoError(error: Error) {
  return isNotFound(error)
    ? "This change can no longer be undone. Hoshino keeps changes for 30 days."
    : "Could not undo this change. Try again.";
}
