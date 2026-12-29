import type { TagConfirmation } from "#/features/connections/queries.ts";

interface RequestText {
  title: string;
  /** What approving does, before the owner decides. */
  effect: string;
  approve: string;
  approved: string;
}

/** What the page says about each kind of request. */
const requests: Record<
  TagConfirmation["operation"],
  (request: TagConfirmation) => RequestText
> = {
  rename_tag: ({ tag, newName }) => ({
    title: `Rename “${tag.name}” to “${newName}”`,
    effect:
      "This changes the name everywhere in your library. The tag stays on the same repositories.",
    approve: "Approve rename",
    approved: `Approved. The tag was renamed to “${newName}”.`,
  }),
};

export function describeRequest(request: TagConfirmation) {
  return requests[request.operation](request);
}

/** Say why a request that is still open cannot be approved as things are. */
export function describeProblem({
  problem,
  newName,
}: Pick<TagConfirmation, "problem" | "newName">) {
  switch (problem) {
    case "changed": {
      return "You cannot approve this, because the tag or its repositories changed after the agent asked. Ask the agent to make a new request.";
    }

    case "name_taken": {
      return `You cannot approve this, because another tag is already called “${newName}”. Rename or delete that tag first, then open this link again.`;
    }

    case "not_permitted": {
      return "You cannot approve this, because the agent can no longer change your tags.";
    }

    case null: {
      return null;
    }

    default: {
      return problem satisfies never;
    }
  }
}

/** Say how a request ended, or null while the owner can still answer it. */
export function describeEnd(request: TagConfirmation) {
  switch (request.status) {
    case "approved": {
      return describeRequest(request).approved;
    }

    case "declined": {
      return "Declined. Nothing changed in your library.";
    }

    case "expired": {
      return "This request has expired, so nothing changed. Requests last 15 minutes. Ask the agent to make a new one.";
    }

    case "pending": {
      return null;
    }

    default: {
      return request.status satisfies never;
    }
  }
}

const visibilities = {
  public: null,
  private: "Private",
  internal: "Internal",
} as const;

/** Say what sets a repository apart, or an empty text for an ordinary one. */
export function describeRepository({
  visibility,
  isActive,
}: TagConfirmation["repositories"][number]) {
  return [
    visibility === null ? "Unknown visibility" : visibilities[visibility],
    isActive ? null : "Inactive",
  ]
    .filter((fact) => fact !== null)
    .join(", ");
}
