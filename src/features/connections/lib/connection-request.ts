import {
  basePermission,
  requiredPermissions,
} from "#/config/mcp-permissions.ts";
import type { Permission } from "#/config/mcp-permissions.ts";
import { authClient } from "#/lib/auth-client.ts";

export { basePermission } from "#/config/mcp-permissions.ts";

export type { Permission } from "#/config/mcp-permissions.ts";

/** Show mandatory and implied permissions as checked and locked. */
export function permissionsToGrant(
  offered: Permission[],
  chosen: ReadonlySet<Permission>
) {
  const fixed = requiredPermissions(chosen);
  fixed.add(basePermission);

  const granted = offered.filter(
    (permission) => fixed.has(permission) || chosen.has(permission)
  );

  return { fixed, granted };
}

/** The signed request in the address bar, exactly as the server sent it. */
export function currentRequest() {
  return window.location.search.slice(1);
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
