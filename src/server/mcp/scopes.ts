import { env } from "#/config/env.ts";
import {
  basePermission,
  needs,
  permissions,
  requiredPermissions,
} from "#/config/mcp-permissions.ts";
import type { Permission } from "#/config/mcp-permissions.ts";

export { basePermission, permissions } from "#/config/mcp-permissions.ts";

export type { Permission } from "#/config/mcp-permissions.ts";

/** Lets a connection renew its access after the browser session ends. */
export const renewalScope = "offline_access";

/** Permissions this release offers and honors, including on existing grants. */
export const enabledPermissions = permissions.filter(
  (permission) => permission !== "tags:write" || env.HOSHINO_MCP_WRITES === "1"
);

/**
 * Keep the permissions that work: enabled in this release and held together
 * with everything they need.
 */
export function usablePermissions(scopes: Iterable<string>) {
  const held = new Set(scopes);
  const usable = new Set<Permission>();

  for (const permission of enabledPermissions) {
    const needed = needs[permission];

    if (held.has(permission) && (!needed || usable.has(needed))) {
      usable.add(permission);
    }
  }

  return [...usable];
}

/** Turn what a client asked for into a request the user can answer. */
export function requestedScopes(scope: string | null) {
  const asked = new Set<string>(scope?.split(" ") ?? enabledPermissions);

  const enabled = new Set(enabledPermissions);

  for (const permission of permissions) {
    if (!enabled.has(permission)) {
      asked.delete(permission);
    }
  }

  for (const dependency of requiredPermissions(asked)) {
    asked.add(dependency);
  }

  asked.add(renewalScope);

  return [...asked].filter(Boolean).join(" ");
}

/** Whether the user can approve exactly these scopes. */
export function isApprovable(scope: string) {
  const approved = scope.split(" ");
  const usable = usablePermissions(approved);

  return (
    usable.includes(basePermission) &&
    approved.includes(renewalScope) &&
    // Anything else is unknown, disabled or missing what it needs.
    new Set(approved).size === usable.length + 1
  );
}
