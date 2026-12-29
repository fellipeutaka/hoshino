import type { AuthInfo } from "@modelcontextprotocol/server";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import {
  and,
  eq,
  exists,
  gt,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  star,
} from "#/db/schema.ts";
import { readableStars } from "#/server/stars/library.ts";
import type { LibraryAccess } from "#/server/stars/library.ts";

import { permissions, usablePermissions } from "./scopes.ts";
import type { Permission } from "./scopes.ts";
import { accessTokenPrefix, hashToken, mcpResource } from "./tokens.ts";

export function clientDisplayName(name: string | null) {
  return name ?? "Unnamed client";
}

/** Read a list of scopes or resources as Better Auth stores it. */
export const scopeListSchema = z.string().transform((value, ctx) => {
  try {
    return z.array(z.string()).parse(JSON.parse(value));
  } catch {
    ctx.addIssue({ code: "custom", message: "Expected a JSON string list" });

    return z.NEVER;
  }
});

function invalidToken(): never {
  throw new OAuthError(
    OAuthErrorCode.InvalidToken,
    "The access token is invalid, expired or revoked"
  );
}

/**
 * The verified agent connection behind a request: who it acts for and what it
 * may do right now. Every tool decides access from this and nothing else.
 */
export const connectionSchema = z.object({
  connectionId: z.string(),
  userId: z.string(),
  clientName: z.string(),
  permissions: z.array(z.enum(permissions)),
  lastUsedAt: z.date().nullable(),
});

export type AgentConnection = z.infer<typeof connectionSchema>;

/**
 * The repositories a connection can read. Internal repositories and unknown
 * visibility have no permission, so no agent reaches them.
 */
export function agentAccess({
  userId,
  permissions: held,
}: AgentConnection): LibraryAccess {
  return {
    userId,
    visibility: held.includes("stars:read:private")
      ? ["public", "private"]
      : ["public"],
  };
}

/** Match connections whose latest approval includes a permission. */
export function hasPermission(permission: Permission) {
  return sql`exists (select 1 from json_each(${oauthConsent.scopes}) where value = ${permission})`;
}

/**
 * Select the connection if it still exists and has this permission when the
 * query runs. A request authenticated before a revocation can still be busy.
 */
export function liveConnection(
  { connectionId, userId }: AgentConnection,
  permission: Permission
) {
  return db
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(
      and(
        eq(oauthConsent.id, connectionId),
        eq(oauthConsent.userId, userId),
        hasPermission(permission)
      )
    );
}

/** Like `readableStars`, but decides again when a write commits. */
export function starsReadableNow(connection: AgentConnection) {
  return and(
    readableStars(agentAccess(connection)),
    or(
      ne(star.visibility, "private"),
      exists(liveConnection(connection, "stars:read:private"))
    )
  );
}

/** A previously issued credential and the latest grant must both allow it. */
export function privateAccessNow(connection: AgentConnection) {
  return connection.permissions.includes("stars:read:private")
    ? exists(liveConnection(connection, "stars:read:private"))
    : sql`false`;
}

/** Every repository in a batch still has to be readable, even for a preview. */
export function targetsReadableNow(
  connection: AgentConnection,
  requiresPrivate: boolean,
  targets: { starId: string }[],
  selection?: { githubRepoIds: number[] }
) {
  // A public-only plan must still be public when committed. Otherwise its
  // receipt would let a later, narrower grant recover private counts.
  const allowed = requiresPrivate
    ? starsReadableNow(connection)
    : readableStars({ userId: connection.userId, visibility: ["public"] });

  const ids = targets.map(({ starId }) => starId);

  const allReadable = (
    column: typeof star.id | typeof star.githubRepoId,
    values: string[] | number[]
  ) =>
    notExists(
      db
        .select({ id: star.id })
        .from(sql`json_each(${JSON.stringify(values)}) as target`)
        .leftJoin(star, and(eq(column, sql`target.value`), allowed))
        .where(isNull(star.id))
    );

  // The first result also reports the size of the saved selection. Protect
  // that count if access to a later repository changed during planning.
  return and(
    requiresPrivate ? privateAccessNow(connection) : undefined,
    allReadable(star.id, ids),
    selection &&
      allReadable(star.githubRepoId, selection.githubRepoIds.slice(ids.length))
  );
}

/**
 * Resolve a token to its live connection. Reads the grant on every request, so
 * revocation and account deletion apply to the next one.
 */
export async function verifyAccessToken(token: string): Promise<AuthInfo> {
  if (!token.startsWith(accessTokenPrefix)) {
    invalidToken();
  }

  const [access] = await db
    .select({
      connectionId: oauthConsent.id,
      userId: oauthConsent.userId,
      clientId: oauthConsent.clientId,
      clientName: oauthClient.name,
      granted: oauthConsent.scopes,
      issued: oauthAccessToken.scopes,
      resources: oauthAccessToken.resources,
      expiresAt: oauthAccessToken.expiresAt,
      lastUsedAt: oauthConsent.lastUsedAt,
    })
    .from(oauthAccessToken)
    .innerJoin(
      oauthConsent,
      and(
        eq(oauthConsent.clientId, oauthAccessToken.clientId),
        eq(oauthConsent.userId, oauthAccessToken.userId)
      )
    )
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(
      and(
        eq(
          oauthAccessToken.token,
          await hashToken(token.slice(accessTokenPrefix.length))
        ),
        gt(oauthAccessToken.expiresAt, new Date()),
        isNull(oauthAccessToken.revoked),
        isNull(oauthAccessToken.confirmation),
        eq(oauthClient.disabled, false)
      )
    );

  if (!access) {
    invalidToken();
  }

  const granted = new Set(scopeListSchema.parse(access.granted));
  const resources = scopeListSchema.nullable().parse(access.resources) ?? [];

  // Computed on every request, so a narrower approval or a disabled feature
  // also applies to tokens issued before the change.
  const usable = usablePermissions(
    scopeListSchema.parse(access.issued).filter((scope) => granted.has(scope))
  );

  return {
    token,
    clientId: access.clientId,
    scopes: usable,
    expiresAt: Math.floor(access.expiresAt.getTime() / 1000),
    resource: resources.includes(mcpResource.href) ? mcpResource : undefined,
    extra: {
      connectionId: access.connectionId,
      userId: access.userId,
      clientName: clientDisplayName(access.clientName),
      permissions: usable,
      lastUsedAt: access.lastUsedAt,
    } satisfies AgentConnection,
  };
}
