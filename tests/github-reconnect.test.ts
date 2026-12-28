import { DatabaseSync } from "node:sqlite";

import { readMigrationFiles } from "drizzle-orm/migrator";
import { describe, expect, it } from "vitest";

describe("GitHub reconnect migration", () => {
  it("clears GitHub credentials and expiry dates while preserving the account for reconnect", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`
      CREATE TABLE account (
        id TEXT PRIMARY KEY, provider_id TEXT, user_id TEXT, account_id TEXT,
        access_token TEXT, refresh_token TEXT, id_token TEXT,
        access_token_expires_at TIMESTAMP, refresh_token_expires_at TIMESTAMP
      );
      INSERT INTO account VALUES
        ('a', 'github', 'user1', '123', 'synthetic-access', 'synthetic-refresh', 'synthetic-id', 1, 2),
        ('b', 'github', 'user2', '456', NULL, 'refresh-only', NULL, NULL, 3),
        ('c', 'credential', 'user3', '789', 'untouched', NULL, NULL, NULL, NULL);
    `);
      const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });
      const migration = migrations.at(7);
      if (!migration) {
        throw new Error("Missing GitHub reconnect migration");
      }
      for (const sql of migration.sql) {
        db.exec(sql);
        db.exec(sql);
      }
      expect(
        db.prepare("SELECT * FROM account ORDER BY id").all()
      ).toMatchObject([
        {
          id: "a",
          provider_id: "github",
          user_id: "user1",
          account_id: "123",
          access_token: null,
          refresh_token: null,
          id_token: null,
          access_token_expires_at: null,
          refresh_token_expires_at: null,
        },
        {
          id: "b",
          provider_id: "github",
          user_id: "user2",
          account_id: "456",
          access_token: null,
          refresh_token: null,
          id_token: null,
          access_token_expires_at: null,
          refresh_token_expires_at: null,
        },
        expect.objectContaining({ id: "c", access_token: "untouched" }),
      ]);
    } finally {
      db.close();
    }
  });
});
