import type { AuthInfo } from "@modelcontextprotocol/server";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import { and, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { oauthAccessToken, oauthClient, oauthConsent } from "#/db/schema.ts";
import type { LibraryAccess } from "#/server/stars/library.ts";

import { permissions, usablePermissions } from "./scopes.ts";
import { accessTokenPrefix, hashToken, mcpResource } from "./tokens.ts";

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
      clientName: access.clientName ?? "Unnamed client",
      permissions: usable,
      lastUsedAt: access.lastUsedAt,
    } satisfies AgentConnection,
  };
}
