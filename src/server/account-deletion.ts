import type { BetterAuthPlugin } from "better-auth";
import {
  createAuthEndpoint,
  sensitiveSessionMiddleware,
} from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { user } from "#/db/schema.ts";
import { resolveAuthStorageStub } from "#/server/secondary-storage.ts";

const recentSignIn = 5 * 60_000;

async function deleteAccount(userId: string, lifetime: number) {
  const storage = await resolveAuthStorageStub();

  const blockedUntil = await storage.beginAccountDeletion(userId, lifetime);

  if (blockedUntil === null) {
    return false;
  }

  try {
    // Check time inside the cascading statement so a queued request cannot
    // start deleting after sign-ins resume. Reserve 30s for D1 execution.
    const result = await db
      .delete(user)
      .where(
        and(
          eq(user.id, userId),
          sql`unixepoch('subsec') * 1000 < ${blockedUntil - 30_000}`
        )
      );

    if (result.meta.changes > 0) {
      return true;
    }
  } catch {
    // Release the guard for a fresh sign-in on either failure or timeout.
  }

  await storage.cancelAccountDeletion(userId, blockedUntil);

  return false;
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
