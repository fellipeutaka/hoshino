import { isNotFound } from "#/features/connections/queries.ts";
import type { AgentChange } from "#/features/connections/queries.ts";
import type { client } from "#/lib/orpc.ts";

type UndoResult = Awaited<ReturnType<typeof client.connections.undo>>;

const operations = { create_tag: "Created tag" };

export function describeChange({ operation, tags }: AgentChange) {
  if (operation === "rename_tag") {
    return tags
      .map(
        ({ name, previousName }) => `Renamed tag “${previousName}” to “${name}”`
      )
      .join(", ");
  }

  return `${operations[operation]} ${tags.map(({ name }) => `“${name}”`).join(", ")}`;
}

/** Say what undo did, or which later work it kept and what to do instead. */
export function describeOutcome(
  { operation, tags: [tag] }: AgentChange,
  result: UndoResult
) {
  const isRename = operation === "rename_tag";

  if (result.status === "undone") {
    return isRename
      ? `Undone. The tag is called “${tag.previousName}” again.`
      : "Undone. The tag is no longer in your library.";
  }

  switch (result.reason) {
    case "in_use": {
      const repositories =
        result.repositories === 1
          ? "1 repository"
          : `${result.repositories} repositories`;

      return `Not undone, because this tag is on ${repositories}. That includes inactive ones, which your library does not show. To remove the tag from all of them, delete it in your library.`;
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
      return `Not undone, because another tag is now called “${tag.previousName}”. Rename or delete that tag in your library, then undo this again.`;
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
