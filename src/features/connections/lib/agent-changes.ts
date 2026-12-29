import { ORPCError } from "@orpc/client";

import type { AgentChange } from "#/features/connections/queries.ts";
import type { client } from "#/lib/orpc.ts";

type UndoResult = Awaited<ReturnType<typeof client.connections.undo>>;

const operations: Record<AgentChange["operation"], string> = {
  create_tag: "Created tag",
};

export function describeChange({ operation, tags }: AgentChange) {
  return `${operations[operation]} ${tags.map(({ name }) => `“${name}”`).join(", ")}`;
}

/** Say what undo did, or which later work it kept and what to do instead. */
export function describeOutcome(result: UndoResult) {
  if (result.status === "undone") {
    return "Undone. The tag is no longer in your library.";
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
