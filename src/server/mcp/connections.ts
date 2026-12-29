import { waitUntil } from "cloudflare:workers";
import {
  and,
  eq,
  gt,
  isNotNull,
  isNull,
  lt,
  lte,
  notExists,
  or,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { db } from "#/db/index.ts";
import {
  oauthAccessToken,
  oauthApproval,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
} from "#/db/schema.ts";

import { removeExpiredHistory } from "./cleanup-history.ts";

const minute = 60 * 1000;
const hour = 60 * minute;
const day = 24 * hour;

/** Anyone can register a client, so unanswered ones do not stay long. */
const unansweredClientLifetime = 7 * day;

/**
 * Claude Code keeps its client ID after losing access and cannot connect once
 * the ID is gone, so clients a user has answered stay much longer.
 */
const knownClientLifetime = 365 * day;

/**
 * How far behind the recorded last use can be. An active connection already
 * writes its renewal this often, so recording use adds at most one more write.
 */
const lastUsePrecision = 15 * minute;

const ago = (duration: number) => new Date(Date.now() - duration);

function withoutToken(condition: SQL | undefined) {
  return notExists(
    db
      .select({ id: oauthRefreshToken.id })
      .from(oauthRefreshToken)
      .where(
        and(
          eq(oauthRefreshToken.clientId, oauthConsent.clientId),
          eq(oauthRefreshToken.userId, oauthConsent.userId),
          condition
        )
      )
  );
}

/**
 * Match connections that nothing can use anymore: 90 days passed without a
 * renewal, the client gave up its token or a reused token ended it.
 *
 * Approval and renewal both take several statements. Anything they touched in
 * the last hour counts as live, so this never matches one halfway through.
 */
export function connectionEnded() {
  return and(
    lt(oauthConsent.updatedAt, ago(hour)),
    withoutToken(
      and(
        isNull(oauthRefreshToken.revoked),
        gt(oauthRefreshToken.expiresAt, new Date())
      )
    ),
    withoutToken(
      and(
        gt(oauthRefreshToken.revoked, ago(hour)),
        isNotNull(oauthRefreshToken.rotatedAt)
      )
    )
  );
}

async function removeUnusable() {
  const now = new Date();

  await db.batch([
    db.delete(oauthConsent).where(connectionEnded()),
    db.delete(oauthAccessToken).where(lt(oauthAccessToken.expiresAt, now)),
    // Rotated tokens stay until they expire. Finding one again means it was
    // copied, and that ends the connection.
    db.delete(oauthRefreshToken).where(lt(oauthRefreshToken.expiresAt, now)),
    // The copy kept for a retry contains the next tokens.
    db
      .update(oauthRefreshToken)
      .set({ rotationReplayResponse: null })
      .where(
        and(
          isNotNull(oauthRefreshToken.rotationReplayResponse),
          lt(oauthRefreshToken.rotationReplayExpiresAt, now)
        )
      ),
    db.delete(oauthApproval).where(lt(oauthApproval.expiresAt, now)),
    db
      .delete(oauthClient)
      .where(
        and(
          or(
            and(
              isNull(oauthClient.lastConnectedAt),
              lt(oauthClient.updatedAt, ago(unansweredClientLifetime))
            ),
            lt(oauthClient.lastConnectedAt, ago(knownClientLifetime))
          ),
          notExists(
            db
              .select({ id: oauthConsent.id })
              .from(oauthConsent)
              .where(eq(oauthConsent.clientId, oauthClient.clientId))
          )
        )
      ),
  ]);
}

/** Commit authorization cleanup first. A history backlog must never roll it back. */
export async function cleanUpAgentData() {
  // Failed D1 queries can include account IDs. Report only the affected work.
  await removeUnusable().catch(() => {
    console.error("[Agent authorization] Cleanup failed");
  });
  await removeExpiredHistory().catch(() => {
    console.error("[Agent history] Cleanup failed");
  });
}

let nextCleanup = 0;

/**
 * Remove expired history and authorization data nothing can use, at most hourly
 * per isolate in addition to the scheduled run. Every read checks expiry
 * and the grant itself, independently of cleanup.
 */
export function scheduleCleanup() {
  if (Date.now() < nextCleanup) {
    return;
  }

  nextCleanup = Date.now() + hour;
  waitUntil(cleanUpAgentData());
}

/**
 * Prepare for a new approval. Approving again after a connection ended starts
 * a new one, so its ID and history never carry over.
 */
export function removeEndedConnection(clientId: string, userId: string) {
  return db
    .delete(oauthConsent)
    .where(
      and(
        eq(oauthConsent.clientId, clientId),
        eq(oauthConsent.userId, userId),
        connectionEnded()
      )
    );
}

/** Keep an unanswered registration while someone is connecting with it. */
export async function touchClient(clientId: string) {
  await db
    .update(oauthClient)
    .set({ updatedAt: new Date() })
    .where(
      and(
        eq(oauthClient.clientId, clientId),
        lt(oauthClient.updatedAt, ago(day))
      )
    );
}

/** Record that a user answered this client or that it received tokens. */
export async function markClientConnected(clientId: string) {
  await db
    .update(oauthClient)
    .set({ lastConnectedAt: new Date() })
    .where(
      and(
        eq(oauthClient.clientId, clientId),
        // A day is precise enough, and renewals happen every few minutes.
        or(
          isNull(oauthClient.lastConnectedAt),
          lt(oauthClient.lastConnectedAt, ago(day))
        )
      )
    );
}

/** Record that an agent used its connection, without delaying the response. */
export function recordUse({
  connectionId,
  lastUsedAt,
}: {
  connectionId: string;
  lastUsedAt: Date | null;
}) {
  const due = ago(lastUsePrecision);

  if (lastUsedAt && lastUsedAt > due) {
    return;
  }

  waitUntil(
    db
      .update(oauthConsent)
      .set({ lastUsedAt: new Date() })
      .where(
        and(
          eq(oauthConsent.id, connectionId),
          // Requests that arrive together write once.
          or(isNull(oauthConsent.lastUsedAt), lte(oauthConsent.lastUsedAt, due))
        )
      )
      .catch(() => {
        console.error("[Agent authorization] Recording last use failed");
      })
  );
}
