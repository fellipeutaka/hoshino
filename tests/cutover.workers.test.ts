import { call } from "@orpc/server";
import { symmetricEncrypt } from "better-auth/crypto";
import { applyD1Migrations, reset } from "cloudflare:test";
import { describe, beforeEach, expect, inject, it, vi } from "vitest";
import type { z } from "zod";

import { db } from "#/db/index.ts";
import { list } from "#/server/router/stars.ts";

import { transfer } from "../scripts/cutover/transfer.ts";
import type { rowSchema } from "../scripts/cutover/transfer.ts";
import { resetDatabase } from "./fixtures/d1.ts";
import { request, signIn, stubSignIn } from "./fixtures/github-auth.ts";

const secret = "synthetic-cutover-secret";

const timestamps = {
  created_at: "2025-01-01T00:00:00",
  updated_at: "2025-01-01T00:00:00",
};

async function snapshot() {
  const repository = {
    user_id: "alice",
    name: "café",
    full_name: "alice/café",
    owner_login: "alice",
    description: "Alice's test",
    html_url: "https://example.org",
    language: null,
    is_private: true,
    is_fork: false,
    is_template: null,
    is_archived: false,
    is_mirror: null,
    is_sponsorable: null,
    stargazers_count: 10,
    starred_at: "2025-01-01T00:00:00.345",
    synced_at: "2025-01-02T00:00:00",
  };

  return {
    user: ["alice", "bob"].map((id) => ({
      id,
      name: id,
      email: `${id}@example.org`,
      email_verified: true,
      image: null,
      ...timestamps,
    })),
    account: [
      {
        id: "a",
        issuer: "local:oauth:github",
        user_id: "alice",
        account_id: "123",
        provider_id: "github",
        access_token: await symmetricEncrypt({
          key: secret,
          data: "synthetic",
        }),
        refresh_token: null,
        id_token: null,
        access_token_expires_at: null,
        refresh_token_expires_at: null,
        scope: "repo",
        password: null,
        ...timestamps,
      },
    ],
    verification: [],
    star: [
      {
        ...repository,
        id: "s1",
        github_repo_id: 5_000_000_001,
        is_starred: false,
      },
      {
        ...repository,
        id: "s2",
        github_repo_id: 5_000_000_002,
        is_starred: true,
      },
    ],
    user_tag: [
      {
        id: "t",
        user_id: "alice",
        name: "Later",
        normalized_name: "later",
        ...timestamps,
      },
    ],
    star_tag: [
      {
        user_id: "alice",
        star_id: "s1",
        tag_id: "t",
        created_at: timestamps.created_at,
      },
    ],
  };
}

async function query(sql: string, params: string[]) {
  const result = await db.$client
    .prepare(sql)
    .bind(...params)
    .all<z.infer<typeof rowSchema>>();

  return result.results;
}

describe("D1 account migration", () => {
  it("preserves account links and credentials while enforcing provider uniqueness", async () => {
    const migrations = inject("migrations");
    await reset();
    await applyD1Migrations(db.$client, migrations.slice(0, 1));
    await query(
      "INSERT INTO user (id, name, email) VALUES ('alice', 'Alice', 'alice@example.org')",
      []
    );
    const token = await symmetricEncrypt({ key: secret, data: "synthetic" });

    await query(
      "INSERT INTO account (id, user_id, issuer, provider_id, account_id, access_token, updated_at) VALUES ('a', 'alice', 'local:oauth:github', 'github', '123', ?, 1)",
      [token]
    );
    await applyD1Migrations(db.$client, migrations);

    await expect(
      query(
        "SELECT id, user_id, provider_id, account_id, access_token FROM account",
        []
      )
    ).resolves.toStrictEqual([
      {
        id: "a",
        user_id: "alice",
        provider_id: "github",
        account_id: "123",
        access_token: token,
      },
    ]);
    await expect(
      query(
        "INSERT INTO account (id, user_id, provider_id, account_id, updated_at) VALUES ('b', 'alice', 'github', '123', 2)",
        []
      )
    ).rejects.toThrow(/UNIQUE constraint failed/u);
  });
});

describe("Neon to D1 cutover", () => {
  beforeEach(resetDatabase);

  it("rejects unrecognized legacy issuers before writing any rows", async () => {
    const source = await snapshot();
    source.account[0].issuer = "other";

    await expect(transfer(source, query, secret, "import")).rejects.toThrow(
      "Unexpected legacy account issuer"
    );
    await expect(query("SELECT * FROM user", [])).resolves.toStrictEqual([]);
  });

  it("preserves encrypted credentials and a tagged inactive star", async () => {
    const source = await snapshot();
    await transfer(source, query, secret, "import");

    await expect(
      query("SELECT access_token FROM account", [])
    ).resolves.toStrictEqual([
      { access_token: source.account[0].access_token },
    ]);
    await expect(
      query(
        "SELECT github_repo_id, is_starred, starred_at, is_template, tag_id FROM star JOIN star_tag ON star.id=star_id",
        []
      )
    ).resolves.toStrictEqual([
      {
        github_repo_id: 5_000_000_001,
        is_starred: 0,
        starred_at: 1_735_689_600_345_000,
        is_template: null,
        tag_id: "t",
      },
    ]);
  });

  it("preserves stars one microsecond apart and lists them in order as Dates", async ({
    onTestFinished,
  }) => {
    const source = await snapshot();
    source.account[0].created_at = "2025-01-01T00:00:00.987654";
    source.star[0].is_starred = true;
    source.star[0].starred_at = "2025-01-01T00:00:00.123456";
    source.star[1].starred_at = "2025-01-01T00:00:00.123457";
    await transfer(source, query, secret, "import");

    await expect(
      query("SELECT id, starred_at FROM star ORDER BY starred_at DESC", [])
    ).resolves.toStrictEqual([
      { id: "s2", starred_at: 1_735_689_600_123_457 },
      { id: "s1", starred_at: 1_735_689_600_123_456 },
    ]);

    stubSignIn(undefined, "alice@example.org");
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const cookie = await signIn();
    const accounts = await request("list-accounts", cookie);

    await expect(accounts.json()).resolves.toMatchObject([
      { id: "a", createdAt: "2025-01-01T00:00:00.987Z" },
    ]);

    const headers = new Headers({ cookie });

    await expect(
      call(list, {}, { context: { headers } })
    ).resolves.toMatchObject({
      items: [
        { id: "s2", starredAt: new Date("2025-01-01T00:00:00.123Z") },
        { id: "s1", starredAt: new Date("2025-01-01T00:00:00.123Z") },
      ],
      total: 2,
    });
  });

  it("rejects timestamps beyond safe integer microseconds before writing any rows", async () => {
    const source = await snapshot();
    // One microsecond beyond Number.MAX_SAFE_INTEGER.
    source.star_tag[0].created_at = "2255-06-05T23:47:34.740992";

    await expect(transfer(source, query, secret, "import")).rejects.toThrow(
      "safe integer microseconds"
    );
    await expect(query("SELECT id FROM user", [])).resolves.toStrictEqual([]);
  });

  it("rejects an incomplete library and resumes only while the existing data matches", async () => {
    const source = await snapshot();
    await transfer(source, query, secret, "import");
    await query("DELETE FROM star_tag", []);

    await expect(transfer(source, query, secret, "verify")).rejects.toThrow(
      "star_tag"
    );
    await expect(transfer(source, query, secret, "import")).rejects.toThrow(
      "not empty"
    );

    await transfer(source, query, secret, "resume");

    await expect(
      query("SELECT star_id FROM star_tag", [])
    ).resolves.toStrictEqual([{ star_id: "s1" }]);

    await query("UPDATE account SET access_token='changed'", []);

    await expect(transfer(source, query, secret, "resume")).rejects.toThrow(
      "account"
    );
    await expect(
      query("SELECT access_token FROM account", [])
    ).resolves.toStrictEqual([{ access_token: "changed" }]);
  });

  it("rejects a cross-user assignment", async () => {
    const source = await snapshot();
    source.star_tag[0].user_id = "bob";

    await expect(transfer(source, query, secret, "import")).rejects.toThrow(
      /foreign key/iu
    );
    await expect(transfer(source, query, secret, "verify")).rejects.toThrow(
      "star_tag"
    );
  });

  it("resumes the same snapshot after a later chunk fails", async () => {
    const source = await snapshot();
    const [, original] = source.star;

    for (let index = 3; index <= 201; index += 1) {
      source.star.push({
        ...original,
        id: `s${index}`,
        github_repo_id: 5_000_000_000 + index,
      });
    }

    await query(
      "CREATE TRIGGER interrupt BEFORE INSERT ON star WHEN NEW.id = 's101' BEGIN SELECT RAISE(ABORT, 'interrupted'); END",
      []
    );

    await expect(transfer(source, query, secret, "import")).rejects.toThrow(
      "interrupted"
    );
    await expect(
      query("SELECT count(*) AS total FROM star", [])
    ).resolves.toStrictEqual([{ total: 100 }]);

    await query("DROP TRIGGER interrupt", []);
    await transfer(source, query, secret, "resume");

    await expect(
      transfer(source, query, secret, "verify")
    ).resolves.toMatchObject({
      user: 2,
      star: 201,
      star_tag: 1,
    });
  });

  it("stops before writing if the Better Auth secret cannot read the source credentials", async () => {
    const source = await snapshot();

    await expect(
      transfer(source, query, "wrong-key", "import")
    ).rejects.toThrow("Better Auth secret");
    await expect(query("SELECT id FROM user", [])).resolves.toStrictEqual([]);
  });
});
