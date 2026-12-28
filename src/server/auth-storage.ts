import { DurableObject } from "cloudflare:workers";

const liveEntry = "key = ? AND (expires_at IS NULL OR expires_at > ?)";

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

  async revokeUserSessions(userId: string, lifetime: number) {
    const now = Date.now();
    const expiresAt = now + lifetime * 1000;
    // Better Auth stores the session index and token records independently.
    // Match the owner too, so a concurrent index update cannot hide a device.
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `DELETE FROM entries WHERE key = ?
           OR CASE WHEN json_valid(value) THEN json_extract(value, '$.session.userId') END = ?`,
        `active-sessions-${userId}`,
        userId
      );
      // Better Auth checks this cutoff on every read, including refreshes
      // that started before deletion and wrote their cached session late.
      this.sql.exec(
        "INSERT OR REPLACE INTO entries (key, value, expires_at) VALUES (?, ?, ?)",
        `revoked-sessions-before-${userId}`,
        String(now + 1),
        expiresAt
      );
    });
    await this.#scheduleCleanup(expiresAt);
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
    this.sql.exec(
      "INSERT OR REPLACE INTO entries (key, value, expires_at) VALUES (?, ?, ?)",
      key,
      value,
      expiresAt
    );

    if (expiresAt !== null) {
      await this.#scheduleCleanup(expiresAt);
    }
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
