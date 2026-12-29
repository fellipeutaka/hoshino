import type { AuthInfo } from "@modelcontextprotocol/server";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import { and, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { oauthAccessToken, oauthClient, oauthConsent } from "#/db/schema.ts";

import { permissions } from "./scopes.ts";
import { accessTokenPrefix, hashToken, mcpResource } from "./tokens.ts";

const list = z.string().transform((value, ctx) => {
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

/** Verified identity of the agent connection behind a request. */
export const connectionSchema = z.object({
  connectionId: z.string(),
  userId: z.string(),
  clientName: z.string(),
});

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

  const issued = new Set(list.parse(access.issued));
  const granted = new Set(list.parse(access.granted));
  const resources = list.nullable().parse(access.resources) ?? [];

  return {
    token,
    clientId: access.clientId,
    // A narrowed grant applies to tokens issued before the change.
    scopes: permissions.filter(
      (permission) => issued.has(permission) && granted.has(permission)
    ),
    expiresAt: Math.floor(access.expiresAt.getTime() / 1000),
    resource: resources.includes(mcpResource.href) ? mcpResource : undefined,
    extra: {
      connectionId: access.connectionId,
      userId: access.userId,
      clientName: access.clientName ?? "Unnamed client",
    } satisfies z.infer<typeof connectionSchema>,
  };
}
