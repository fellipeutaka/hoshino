import { ORPCError } from "@orpc/client";

import type { AgentChange } from "#/features/connections/queries.ts";
import type { client } from "#/lib/orpc.ts";

type UndoResult = Awaited<ReturnType<typeof client.connections.undo>>;

const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

const repositories = (count: number) =>
  counted(count, "repository", "repositories");

export const assignments = (count: number) =>
  counted(count, "tag assignment", "tag assignments");

const shownNames = 5;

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

    default: {
      return operation satisfies never;
    }
  }
}

const editedSince = (count: number) =>
  `${count === 1 ? "was" : "were"} edited after the agent’s change.`;

/** Say what undo did, or which later work it kept and what to do instead. */
export function describeOutcome(result: UndoResult) {
  if (result.status === "undone") {
    const { reversed, skipped } = result;

    if (reversed + skipped === 0) {
      return "Undone. The tag is no longer in your library.";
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
      return "Not undone, because this tag was edited after the agent created it. You can still delete it in your library.";
    }

    case "deleted": {
      return "Nothing to undo, because this tag was already deleted.";
    }

    default: {
      return result satisfies never;
    }
  }
}

export function describeUndoError(error: Error) {
  return error instanceof ORPCError && error.status === 404
    ? "This change can no longer be undone. Hoshino keeps changes for 30 days."
    : "Could not undo this change. Try again.";
}
