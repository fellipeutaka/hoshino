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

async function deleteAccount(userId: string, lifetime: number) {
  const storage = await resolveAuthStorageStub();

  if (!(await storage.beginAccountDeletion(userId, lifetime))) {
    return false;
  }

  try {
    // One D1 statement cascades to credentials, stars, tags and assignments.
    await db.delete(user).where(eq(user.id, userId));
  } catch {
    await storage.cancelAccountDeletion(userId);

    return false;
  }

  return true;
}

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

        let deleted: boolean;

        try {
          deleted = await deleteAccount(
            session.userId,
            ctx.context.sessionConfig.expiresIn
          );
        } catch {
          throw ctx.error("SERVICE_UNAVAILABLE");
        }

        deleteSessionCookie(ctx);

        if (!deleted) {
          throw ctx.error("SERVICE_UNAVAILABLE", {
            code: "SIGN_IN_TO_RETRY",
            message: "Sign in again to retry account deletion.",
          });
        }

        return await ctx.json({ success: true });
      }
    ),
  },
} satisfies BetterAuthPlugin;
