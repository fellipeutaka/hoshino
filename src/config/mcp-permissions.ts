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

export const needs: Partial<Record<Permission, Permission>> = {
  "stars:read:private": "stars:read",
  "tags:read": "stars:read",
  "tags:write": "tags:read",
};

/** The optional permissions implied by a set of choices. The client
 * must explicitly request public stars for a grant to be approvable.
 */
export function requiredPermissions(selected: ReadonlySet<string>) {
  const required = new Set<Permission>();

  for (const permission of permissions.toReversed()) {
    const dependency = needs[permission];

    if (
      dependency &&
      dependency !== basePermission &&
      (selected.has(permission) || required.has(permission))
    ) {
      required.add(dependency);
    }
  }

  return required;
}
