import type { BetterAuthPlugin } from "better-auth";
import {
  createAuthEndpoint,
  sensitiveSessionMiddleware,
} from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { user } from "#/db/schema.ts";
import { resolveAuthStorageStub } from "#/server/secondary-storage.ts";

const recentSignIn = 5 * 60_000;

export const accountDeletion = {
  id: "account-deletion",
  endpoints: {
    deleteAccount: createAuthEndpoint(
      "/delete-account",
      {
        method: "POST",
        use: [sensitiveSessionMiddleware],
        body: z.strictObject({ sessionId: z.string() }),
      },
      async (ctx) => {
        const { session } = ctx.context.session;
        // Bind confirmation to the session that opened the dialog, even if
        // another tab has since switched accounts.
        const age = Date.now() - session.createdAt.getTime();

        if (
          session.id !== ctx.body.sessionId ||
          !(age >= 0 && age < recentSignIn)
        ) {
          throw ctx.error("FORBIDDEN");
        }

        // Revocation goes first. If D1 fails, signing back in permits a retry
        // without ever leaving live sessions for a deleted account.
        try {
          const storage = await resolveAuthStorageStub();
          await storage.revokeUserSessions(
            session.userId,
            ctx.context.sessionConfig.expiresIn
          );
        } catch {
          throw ctx.error("SERVICE_UNAVAILABLE");
        }

        try {
          // One D1 statement cascades to credentials, stars, tags and assignments.
          await db.delete(user).where(eq(user.id, session.userId));
        } catch {
          deleteSessionCookie(ctx);
          throw ctx.error("SERVICE_UNAVAILABLE", {
            code: "SIGN_IN_TO_RETRY",
            message: "Sign in again to retry account deletion.",
          });
        }

        deleteSessionCookie(ctx);

        return await ctx.json({ success: true });
      }
    ),
  },
} satisfies BetterAuthPlugin;
