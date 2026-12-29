import { authClient } from "#/lib/auth-client.ts";
import type { client } from "#/lib/orpc.ts";

export type Permission = Awaited<
  ReturnType<typeof client.connections.describeRequest>
>["permissions"][number];

/** The permission every connection includes. */
export const basePermission = "stars:read" satisfies Permission;

/**
 * Turn the user's choices into the permissions to approve. The server refuses
 * a combination that does not hold together.
 */
export function permissionsToGrant(
  offered: Permission[],
  chosen: ReadonlySet<Permission>
) {
  return offered.filter(
    (permission) =>
      permission === basePermission ||
      chosen.has(permission) ||
      (permission === "tags:read" && chosen.has("tags:write"))
  );
}

/** The signed request in the address bar, exactly as the server sent it. */
export function currentRequest() {
  return window.location.search.slice(1);
}

export function signInToReview() {
  void authClient.signIn.social({
    provider: "github",
    callbackURL: window.location.href,
  });
}

/** Answer the request. Better Auth's client then returns to the agent. */
export async function answerConnectionRequest(answer: {
  /** The approved permissions, or null to decline. */
  permissions: Permission[] | null;
  query: string;
  sessionId: string;
}) {
  const { error } = await authClient.$fetch("/oauth2/consent", {
    method: "POST",
    body: {
      accept: answer.permissions !== null,
      oauth_query: answer.query,
      sessionId: answer.sessionId,
      ...(answer.permissions && {
        scope: [...answer.permissions, "offline_access"].join(" "),
      }),
    },
  });

  if (error) {
    throw new Error("Could not answer the connection request");
  }
}
