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
