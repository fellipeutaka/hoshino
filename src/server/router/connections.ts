import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { env } from "#/config/env.ts";
import { db } from "#/db/index.ts";
import { oauthClient } from "#/db/schema.ts";
import { enabledPermissions } from "#/server/mcp/scopes.ts";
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

export default { describeRequest };
