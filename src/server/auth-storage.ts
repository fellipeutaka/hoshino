import { DurableObject } from "cloudflare:workers";
import { z } from "zod";

const approvalSchema = z.object({
  type: z.literal("authorization_code"),
  userId: z.string(),
  startedAt: z.number().optional(),
});

function pendingApproval(value: string) {
  try {
    const entry = z.object({ value: z.string() }).parse(JSON.parse(value));

    return approvalSchema.parse(JSON.parse(entry.value));
  } catch {
    // Better Auth also stores opaque verification values.
    return null;
  }
}

const liveEntry = "key = ? AND (expires_at IS NULL OR expires_at > ?)";

const usageSchema = z.record(
  z.string(),
  z.object({ used: z.number(), resetsAt: z.number() })
);

export interface Budget {
  /** Identifies the counter within its entry. */
  name: string;
  limit: number;
  /** How long a counter runs after its first use before it starts over. */
  seconds: number;
  /** How much of the limit this uses. Must not exceed it. Defaults to 1. */
  amount?: number;
}

export class AuthStorage extends DurableObject {
  private readonly sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS entries (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      expires_at INTEGER
    )`);
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS by_expiry ON entries (expires_at)"
    );
  }

  get(key: string) {
    const [entry] = this.sql.exec<{ value: string }>(
      `SELECT value FROM entries WHERE ${liveEntry}`,
      key,
      Date.now()
    );

    return entry?.value;
  }

  delete(key: string) {
    this.sql.exec("DELETE FROM entries WHERE key = ?", key);
  }

  async beginAccountDeletion(userId: string, lifetime: number) {
    const blocked = `deleting-account-${userId}`;
    // A stopped Worker cannot release its guard. Bound the pause on new
    // sign-ins separately from the lifetime of the revoked cookies.
    const blockedUntil = Date.now() + 60_000;
    await this.#scheduleCleanup(blockedUntil);

    // Only the request that installed the guard may release it on failure.
    if (this.get(blocked)) {
      return null;
    }

    // Better Auth stores the session index and token records independently.
    // Match the owner too, so a concurrent index update cannot hide a device.
    // Unredeemed agent approvals nest their owner in a serialized value.
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `DELETE FROM entries WHERE key = ?1
           OR CASE WHEN json_valid(value) THEN json_extract(value, '$.session.userId') END = ?2
           OR CASE WHEN json_valid(value) AND json_valid(json_extract(value, '$.value'))
             THEN json_extract(json_extract(value, '$.value'), '$.userId') END = ?2`,
        `active-sessions-${userId}`,
        userId
      );
      // Better Auth checks this cutoff on reads. Even a callback that writes
      // its session after the guard expires cannot restore an old cookie.
      this.sql.exec(
        `INSERT OR REPLACE INTO entries (key, value, expires_at)
         VALUES (?, '1', ?), (?, ?, ?)`,
        blocked,
        blockedUntil,
        `revoked-sessions-before-${userId}`,
        String(blockedUntil),
        blockedUntil + lifetime * 1000
      );
    });

    return blockedUntil;
  }

  cancelAccountDeletion(userId: string, blockedUntil: number) {
    // D1 may still be unavailable. Let a fresh sign-in retry, but revoke
    // everything started before the failure, including in-flight callbacks.
    this.ctx.storage.transactionSync(() => {
      const removed = this.sql.exec(
        "DELETE FROM entries WHERE key = ? AND expires_at = ?",
        `deleting-account-${userId}`,
        blockedUntil
      );

      if (!removed.rowsWritten) {
        return;
      }

      this.sql.exec(
        "UPDATE entries SET value = ? WHERE key = ?",
        String(Date.now() + 1),
        `revoked-sessions-before-${userId}`
      );
    });
  }

  getAndDelete(key: string) {
    const [entry] = this.sql.exec<{ value: string }>(
      `DELETE FROM entries WHERE ${liveEntry} RETURNING value`,
      key,
      Date.now()
    );

    return entry?.value;
  }

  async set(key: string, value: string, ttl?: number) {
    const expiresAt = ttl === undefined ? null : Date.now() + ttl * 1000;
    await this.#writeEntry(key, value, expiresAt);
  }

  async #writeEntry(key: string, value: string, expiresAt: number | null) {
    // An OAuth approval can finish after the deletion sweep, even after
    // the short sign-in guard ends. Check the longer session cutoff too.
    if (key.startsWith("verification:")) {
      const approval = pendingApproval(value);

      if (
        approval &&
        (this.get(`deleting-account-${approval.userId}`) ||
          (approval.startedAt ?? 0) <
            Number(this.get(`revoked-sessions-before-${approval.userId}`)))
      ) {
        return;
      }
    }

    this.sql.exec(
      `INSERT OR REPLACE INTO entries (key, value, expires_at)
       SELECT ?1, ?2, ?3 WHERE NOT EXISTS (
         SELECT 1 FROM entries WHERE key = 'deleting-account-' || CASE
           WHEN ?1 LIKE 'active-sessions-%' THEN substr(?1, length('active-sessions-') + 1)
           WHEN json_valid(?2) THEN json_extract(?2, '$.session.userId')
         END AND expires_at > ?4
       )`,
      key,
      value,
      expiresAt,
      Date.now()
    );

    if (expiresAt !== null) {
      await this.#scheduleCleanup(expiresAt);
    }
  }

  async startCooldown(key: string, ttl: number) {
    // The live check and SQLite write both run before the first await.
    const now = Date.now();

    const [active] = this.sql.exec<{ expires_at: number }>(
      "SELECT expires_at FROM entries WHERE key = ? AND expires_at > ?",
      key,
      now
    );

    if (active) {
      return { started: false, expiresAt: active.expires_at };
    }

    const expiresAt = now + ttl * 1000;
    await this.#writeEntry(key, "1", expiresAt);

    return { started: true, expiresAt };
  }

  async increment(key: string, ttl: number) {
    // SQLite operations before the first await run in one Durable Object transaction.
    const [counter] = this.sql.exec<{ value: string }>(
      `UPDATE entries SET value = value + 1
       WHERE ${liveEntry}
       RETURNING value`,
      key,
      Date.now()
    );

    if (counter) {
      return Number(counter.value);
    }

    await this.set(key, "1", ttl);

    return 1;
  }

  /**
   * Use every budget, or none of them when one would go over its limit. Returns
   * the budget that takes longest to recover, or null when all had room.
   *
   * A refusal changes nothing, so retrying early never extends the wait. All
   * counters share one entry, which keeps this at one row written.
   */
  async spend(key: string, budgets: readonly Budget[]) {
    // Everything before the first await runs without other requests between.
    const now = Date.now();
    const stored = this.get(key);

    const usage = Object.fromEntries(
      Object.entries(
        stored === undefined ? {} : usageSchema.parse(JSON.parse(stored))
      ).filter(([, { resetsAt }]) => resetsAt > now)
    );

    let spent: { name: string; resetsAt: number } | undefined;

    for (const { name, limit, seconds, amount = 1 } of budgets) {
      const counter = usage[name] ?? {
        used: 0,
        resetsAt: now + seconds * 1000,
      };

      const used = counter.used + amount;

      if (used > limit && counter.resetsAt > (spent?.resetsAt ?? 0)) {
        spent = { name, resetsAt: counter.resetsAt };
      }

      usage[name] = { ...counter, used };
    }

    if (spent) {
      return {
        name: spent.name,
        retryAt: new Date(spent.resetsAt).toISOString(),
        retryAfterSeconds: Math.ceil((spent.resetsAt - now) / 1000),
      };
    }

    const value = JSON.stringify(usage);

    const expiresAt = Math.max(
      ...Object.values(usage).map(({ resetsAt }) => resetsAt)
    );

    // Leaving the indexed expiry alone saves a row on almost every request.
    const updated = this.sql.exec(
      "UPDATE entries SET value = ? WHERE key = ? AND expires_at = ?",
      value,
      key,
      expiresAt
    );

    if (updated.rowsWritten === 0) {
      await this.#writeEntry(key, value, expiresAt);
    }

    return null;
  }

  async #scheduleCleanup(expiresAt: number) {
    const alarm = await this.ctx.storage.getAlarm();

    if (alarm === null || alarm > expiresAt) {
      await this.ctx.storage.setAlarm(expiresAt);
    }
  }

  async alarm() {
    this.sql.exec("DELETE FROM entries WHERE expires_at <= ?", Date.now());

    const { next } = this.sql
      .exec<{ next: number | null }>(
        "SELECT MIN(expires_at) AS next FROM entries"
      )
      .one();

    if (next !== null) {
      await this.ctx.storage.setAlarm(next);
    }
  }
}
