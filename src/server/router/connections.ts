import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { env } from "#/config/env.ts";
import { db } from "#/db/index.ts";
import { oauthClient, oauthConsent } from "#/db/schema.ts";
import { scopeListSchema } from "#/server/mcp/access.ts";
import { listChangedRepositories } from "#/server/mcp/changed-repositories.ts";
import { connectionEnded, scheduleCleanup } from "#/server/mcp/connections.ts";
import {
  historyCursorSchema,
  listChanges,
  undoChange,
} from "#/server/mcp/history.ts";
import {
  enabledPermissions,
  permissions,
  usablePermissions,
} from "#/server/mcp/scopes.ts";
import { undoRename } from "#/server/mcp/undo-rename.ts";
import { authorized } from "#/server/middleware/auth.ts";

/** Describe a signed connection request for the user who will answer it. */
export const describeRequest = authorized
  .input(z.object({ query: z.string().max(8192) }))
  .handler(async ({ input }) => {
    const params = new URLSearchParams(input.query);

    if (
      env.HOSHINO_MCP !== "1" ||
      !(await verifyOAuthQueryParams(input.query, env.BETTER_AUTH_SECRET))
    ) {
      throw new ORPCError("NOT_FOUND");
    }

    const [client] = await db
      .select({ name: oauthClient.name })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, params.get("client_id") ?? ""));

    const redirectUri = z.url().safeParse(params.get("redirect_uri"));

    if (!client || !redirectUri.success) {
      throw new ORPCError("NOT_FOUND");
    }

    const requested = new Set(params.get("scope")?.split(" "));

    return {
      clientName: client.name ?? "Unnamed client",
      // Private-use schemes such as `app:/callback` have no host.
      destination: new URL(redirectUri.data).host || redirectUri.data,
      permissions: enabledPermissions.filter((permission) =>
        requested.has(permission)
      ),
    };
  });

/** What every private request from a page about agents includes. */
export const pageSchema = z.object({
  /** The session whose data the page shows. */
  sessionId: z.string(),
});

/** Refuse a page left open while another tab changed the session. */
export function assertCurrentPage(
  { sessionId }: z.infer<typeof pageSchema>,
  session: { id: string }
) {
  if (sessionId !== session.id) {
    throw new ORPCError("FORBIDDEN");
  }
}

/** List the user's live connections, most recent first. */
export const list = authorized
  .input(pageSchema)
  .handler(async ({ context, input }) => {
    assertCurrentPage(input, context.session);

    const connections = await db
      .select({
        id: oauthConsent.id,
        clientName: oauthClient.name,
        granted: oauthConsent.scopes,
        connectedAt: oauthConsent.createdAt,
        lastUsedAt: oauthConsent.lastUsedAt,
      })
      .from(oauthConsent)
      .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
      .where(
        // Ended connections stay stored until the next cleanup.
        and(
          eq(oauthConsent.userId, context.user.id),
          sql`not ${connectionEnded()}`
        )
      )
      .orderBy(desc(oauthConsent.createdAt), desc(oauthConsent.id));

    return connections.map(({ granted, clientName, ...connection }) => {
      const scopes = new Set(scopeListSchema.parse(granted));
      const active = env.HOSHINO_MCP === "1" ? usablePermissions(scopes) : [];

      const current = new Set(active);

      return {
        ...connection,
        clientName: clientName ?? "Unnamed client",
        permissions: active,
        paused: permissions.filter(
          (name) => scopes.has(name) && !current.has(name)
        ),
      };
    });
  });

/** End a connection, unless it is already gone. Its tokens go with it. */
export const revoke = authorized
  .input(pageSchema.extend({ connectionId: z.string() }))
  .handler(async ({ context, input }) => {
    assertCurrentPage(input, context.session);

    // Keep the client: Claude Code reconnects with the ID it already has.
    await db
      .delete(oauthConsent)
      .where(
        and(
          eq(oauthConsent.id, input.connectionId),
          eq(oauthConsent.userId, context.user.id)
        )
      );
  });

/** Page through what agents changed in the last 30 days, most recent first. */
export const activity = authorized
  .input(pageSchema.extend({ cursor: historyCursorSchema.optional() }))
  .handler(async ({ context, input }) => {
    assertCurrentPage(input, context.session);
    // The owner may have no connection left to trigger it.
    scheduleCleanup();

    return await listChanges(context.user.id, input.cursor);
  });

export const changedRepositories = authorized
  .input(
    pageSchema.extend({ changeId: z.string(), cursor: z.string().optional() })
  )
  .handler(async ({ context, input }) => {
    assertCurrentPage(input, context.session);

    return await listChangedRepositories(
      context.user.id,
      input.changeId,
      input.cursor
    );
  });

/** Undo an agent's change, unless that would discard a later edit. */
export const undo = authorized
  .input(pageSchema.extend({ changeId: z.string() }))
  .handler(async ({ context, input }) => {
    assertCurrentPage(input, context.session);

    // Each kind of change has its own way back and finds only its own changes.
    const result =
      (await undoRename(context.user.id, input.changeId)) ??
      (await undoChange(context.user.id, input.changeId));

    if (!result) {
      throw new ORPCError("NOT_FOUND");
    }

    return result;
  });

export default {
  activity,
  changedRepositories,
  describeRequest,
  list,
  revoke,
  undo,
};
