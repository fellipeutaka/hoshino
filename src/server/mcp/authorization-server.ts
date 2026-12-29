import "@tanstack/react-start/server-only";
import { mcp } from "@better-auth/mcp";
import type { BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
  isAPIError,
} from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { waitUntil } from "cloudflare:workers";
import { and, eq, lt } from "drizzle-orm";
import { z } from "zod";

import { env } from "#/config/env.ts";
import { db } from "#/db/index.ts";
import * as schema from "#/db/schema.ts";
import { secondaryStorage } from "#/server/secondary-storage.ts";

import { permissions, renewalScope } from "./scopes.ts";
import {
  accessTokenPrefix,
  hashToken,
  mcpResource,
  refreshTokenPrefix,
} from "./tokens.ts";

const minute = 60;
const day = 24 * 60 * minute;
const codeLifetime = 10 * minute;

const approvalSchema = z.object({
  accept: z.literal(true),
  sessionId: z.string(),
});

const approvals: BetterAuthPlugin = {
  id: "agent-approvals",
  hooks: {
    before: [
      {
        // Agents run on the user's device and cannot keep a secret.
        matcher: ({ path }) => path === "/oauth2/register",
        handler: createAuthMiddleware(async () => {
          await Promise.resolve();

          return { context: { body: { token_endpoint_auth_method: "none" } } };
        }),
      },
      {
        matcher: ({ path, body }) =>
          path === "/oauth2/consent" &&
          z.object({ accept: z.literal(true) }).safeParse(body).success,
        handler: createAuthMiddleware(async (ctx) => {
          const approval = approvalSchema.safeParse(ctx.body);
          const current = await getSessionFromCtx(ctx);

          // Another tab may have switched accounts since the page opened.
          if (!current || current.session.id !== approval.data?.sessionId) {
            throw new APIError("FORBIDDEN", { code: "SESSION_CHANGED" });
          }

          const expiresAt = new Date(Date.now() + codeLifetime * 1000);

          await db.batch([
            db
              .delete(schema.oauthApproval)
              .where(lt(schema.oauthApproval.expiresAt, new Date())),
            db
              .insert(schema.oauthApproval)
              .values({
                id: current.session.id,
                userId: current.user.id,
                expiresAt,
              })
              .onConflictDoUpdate({
                target: schema.oauthApproval.id,
                set: { expiresAt },
              }),
          ]);
        }),
      },
    ],
  },
};

/** Refuse a code whose connection was revoked before the client redeemed it. */
async function assertGranted(userId: string, clientId: string) {
  const { oauthConsent } = schema;

  const [grant] = await db
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(
      and(eq(oauthConsent.clientId, clientId), eq(oauthConsent.userId, userId))
    );

  if (!grant) {
    throw new APIError("BAD_REQUEST", {
      error: "invalid_grant",
      error_description: "The connection was revoked",
    });
  }
}

function createAuthorizationServer() {
  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: { ...schema, session: schema.oauthApproval },
    }),
    secondaryStorage,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    session: {
      // The OAuth provider refuses to start without these. AuthStorage remains
      // the only authority for browser sessions: with preservation on, a miss
      // there never falls back to D1. See docs/mcp-authorization.md.
      storeSessionInDatabase: true,
      preserveSessionInDatabase: true,
      disableSessionRefresh: true,
    },
    // Failed D1 queries carry account IDs and token digests. Let them reach
    // authorizationResponse, and keep attached details out of the logs.
    onAPIError: { throw: true },
    logger: {
      log: (level, message) => {
        console[level](`[Agent authorization] ${message}`);
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      backgroundTasks: { handler: waitUntil },
    },
    plugins: [
      approvals,
      mcp({
        resource: mcpResource.href,
        loginPage: "/connect",
        consentPage: "/connect",
        scopes: [...permissions, renewalScope],
        grantTypes: ["authorization_code", "refresh_token"],
        // Opaque tokens live in D1 beside their grant, so revocation reaches
        // access that was already issued. A signed JWT would stay valid.
        disableJwtPlugin: true,
        storeTokens: { hash: hashToken },
        prefix: {
          opaqueAccessToken: accessTokenPrefix,
          refreshToken: refreshTokenPrefix,
        },
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        advertisedMetadata: { token_endpoint_auth_methods_supported: ["none"] },
        // The endpoint accepts bearer tokens only, so never issue bound ones.
        dpop: { signingAlgorithms: [] },
        codeExpiresIn: codeLifetime,
        accessTokenExpiresIn: 15 * minute,
        // Every renewal restarts this window, so only inactivity ends it.
        refreshTokenExpiresIn: 90 * day,
        // Runs after the request is validated and before any token exists.
        customTokenResponseFields: async ({ user, verificationValue }) => {
          if (user && verificationValue) {
            await assertGranted(user.id, verificationValue.query.client_id);
          }

          return {};
        },
      }),
    ],
  });
}

let server: ReturnType<typeof createAuthorizationServer> | undefined;

/**
 * The OAuth 2.1 server for agent connections. It reads the browser session but
 * never creates, extends or ends one; `#/server/auth.ts` keeps doing that.
 */
function authorizationServer() {
  if (!server) {
    server = createAuthorizationServer();
    // Startup reads D1. Later requests share this promise, so the request that
    // began it must stay alive until it settles.
    waitUntil(server.$context);
  }

  return server;
}

export async function authorizationResponse(request: Request) {
  try {
    return await authorizationServer().handler(request);
  } catch (error) {
    if (isAPIError(error)) {
      return Response.json(error.body ?? null, {
        status: error.statusCode,
        headers: error.headers,
      });
    }

    console.error("[Agent authorization] Request failed");

    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
