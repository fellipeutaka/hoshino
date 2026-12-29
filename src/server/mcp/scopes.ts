/** Permissions a user can grant to an agent connection. */
export const permissions = [
  "stars:read",
  "stars:read:private",
  "tags:read",
  "tags:write",
] as const;

/** Lets a connection renew its access after the browser session ends. */
export const renewalScope = "offline_access";
