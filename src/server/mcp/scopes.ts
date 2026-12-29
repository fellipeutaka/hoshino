import { env } from "#/config/env.ts";

/**
 * Permissions a user can grant to an agent connection. Each one comes after
 * the permission it needs.
 */
export const permissions = [
  "stars:read",
  "stars:read:private",
  "tags:read",
  "tags:write",
] as const;

export type Permission = (typeof permissions)[number];

/** The permission every connection has. Without it an agent gets nothing. */
export const basePermission = "stars:read" satisfies Permission;

const needs: Partial<Record<Permission, Permission>> = {
  "stars:read:private": "stars:read",
  "tags:read": "stars:read",
  "tags:write": "tags:read",
};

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

  for (const permission of permissions) {
    if (!enabledPermissions.includes(permission)) {
      asked.delete(permission);
    }
  }

  if (asked.has("tags:write")) {
    asked.add("tags:read");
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
