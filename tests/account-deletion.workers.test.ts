import { createRouterClient } from "@orpc/server";
import { createControlledPromise } from "@tanstack/react-router";
import { runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { account, star, starTag, user, userTag } from "#/db/schema.ts";
import { auth } from "#/server/auth.ts";
import router from "#/server/router/index.ts";

import { resetDatabase } from "./fixtures/d1.ts";
import {
  request,
  secondGithub,
  signIn,
  stubSignIn,
} from "./fixtures/github-auth.ts";
import { githubStarredRepo } from "./fixtures/github-stars.ts";
import { advancePastCooldown } from "./fixtures/sync-cooldown.ts";

// Misina captures fetch when the production GitHub client is imported.
const githubFetch = vi.hoisted(() => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);

  return fetch;
});

function beforeNextD1Write(interleave: () => Promise<void>) {
  const prepare = db.$client.prepare.bind(db.$client);
  vi.spyOn(db.$client, "prepare").mockImplementationOnce((sql) => {
    const statement = prepare(sql);
    const bind = statement.bind.bind(statement);
    vi.spyOn(statement, "bind").mockImplementationOnce((...values) => {
      const bound = bind(...values);
      const run = bound.run.bind(bound);
      vi.spyOn(bound, "run").mockImplementationOnce(async () => {
        await interleave();

        return await run();
      });

      return bound;
    });

    return statement;
  });
}

async function signedIn() {
  const cookie = await signIn();
  const response = await request("get-session", cookie);

  const { session, user: profile } = z
    .object({
      session: z.object({ id: z.string() }),
      user: z.object({ id: z.string() }),
    })
    .parse(await response.json());

  const client = createRouterClient(router, {
    context: { headers: new Headers({ cookie }) },
  });

  return {
    cookie,
    userId: profile.id,
    sessionId: session.id,
    client,
    remove: async () =>
      await request("delete-account", cookie, { sessionId: session.id }),
  };
}

describe("Hoshino account deletion", () => {
  beforeEach(async () => {
    githubFetch.mockReset();
    await resetDatabase();
    stubSignIn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("removes the profile and credentials and invalidates every session on the next request", async () => {
    const alice = await signedIn();
    const phone = await signedIn();

    expect(phone.sessionId).not.toBe(alice.sessionId);

    const result = await alice.remove();

    await expect(result.json()).resolves.toStrictEqual({ success: true });
    await expect(db.select().from(user)).resolves.toStrictEqual([]);
    await expect(db.select().from(account)).resolves.toStrictEqual([]);

    await Promise.all(
      [alice, phone].map(async ({ cookie }) => {
        const session = await request("get-session", cookie);

        await expect(session.json()).resolves.toBeNull();
      })
    );
  });

  it("requires a signed-in session confirmed in the last five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const alice = await signedIn();
    const other = await signedIn();
    const body = { sessionId: alice.sessionId };

    await expect(request("delete-account", "", body)).resolves.toMatchObject({
      status: 401,
    });
    await expect(
      request("delete-account", other.cookie, body)
    ).resolves.toMatchObject({ status: 403 });

    vi.setSystemTime(Date.now() + 5 * 60_000);

    await expect(alice.remove()).resolves.toMatchObject({ status: 403 });
    await expect(alice.client.tags.list()).resolves.toStrictEqual([]);

    const recent = await signedIn();

    await expect(recent.remove()).resolves.toMatchObject({ status: 200 });
  });

  it("allows a retry after session cleanup is interrupted without losing the library", async () => {
    const alice = await signedIn();
    const tag = await alice.client.tags.create({ name: "Reading" });
    const storage = exports.AuthStorage.getByName("better-auth");
    await runInDurableObject(storage, (_, state) => {
      state.storage.sql.exec(`
        CREATE TRIGGER reject_cleanup BEFORE DELETE ON entries
        WHEN OLD.key LIKE 'active-sessions-%'
        BEGIN SELECT RAISE(ABORT, 'synthetic cleanup failure'); END
      `);
    });

    await expect(alice.remove()).resolves.toMatchObject({ status: 503 });

    await runInDurableObject(storage, (_, state) => {
      state.storage.sql.exec("DROP TRIGGER reject_cleanup");
    });

    await expect(alice.client.tags.list()).resolves.toStrictEqual([tag]);
    await expect(alice.remove()).resolves.toMatchObject({ status: 200 });
    await expect(db.select().from(user)).resolves.toStrictEqual([]);
  });

  it("rejects a concurrent sign-in between session revocation and the D1 cascade", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const alice = await signedIn();
    let concurrent = "";

    // Run a real second callback just before the isolated D1 delete executes.
    beforeNextD1Write(async () => {
      vi.setSystemTime(Date.now() + 1000);
      concurrent = await signIn();
    });

    await expect(alice.remove()).resolves.toMatchObject({ status: 200 });
    expect(concurrent).not.toBe("");

    const session = await request("get-session", concurrent);

    await expect(session.json()).resolves.toBeNull();
  });

  it.each(["refresh", "new sign-in"])(
    "rejects a delayed %s written after the account was deleted",
    async (kind) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const alice = await signedIn();
      const storage = exports.AuthStorage.getByName("better-auth");

      const cached = await runInDurableObject(storage, (_, state) =>
        state.storage.sql
          .exec<{ key: string; value: string }>(
            `SELECT key, value FROM entries WHERE CASE WHEN json_valid(value)
          THEN json_extract(value, '$.session.userId') END = ?`,
            alice.userId
          )
          .one()
      );

      await expect(alice.remove()).resolves.toMatchObject({ status: 200 });

      let { value } = cached;

      if (kind === "new sign-in") {
        vi.setSystemTime(Date.now() + 1000);

        const entry = z
          .object({ session: z.looseObject({}), user: z.looseObject({}) })
          .parse(JSON.parse(value));

        value = JSON.stringify({
          ...entry,
          session: { ...entry.session, createdAt: new Date() },
        });
      }

      await storage.set(cached.key, value, 600);

      const session = await request("get-session", alice.cookie);

      await expect(session.json()).resolves.toBeNull();
    }
  );

  it("allows a fresh sign-in and retry if the Worker stops just after revocation", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const alice = await signedIn();
    const storage = exports.AuthStorage.getByName("better-auth");

    // The Worker disappeared without reaching D1 or releasing the guard.
    await storage.beginAccountDeletion(alice.userId, 604_800);
    vi.setSystemTime(Date.now() + 61_000);

    const previous = await request("get-session", alice.cookie);

    await expect(previous.json()).resolves.toBeNull();

    const retry = await signedIn();

    expect(retry.userId).toBe(alice.userId);
    await expect(retry.remove()).resolves.toMatchObject({ status: 200 });
  });

  it("removes unredeemed agent approvals of the deleted account only", async () => {
    const alice = await signedIn();
    const { internalAdapter } = await auth.$context;

    // The agent authorization server stores its codes this way.
    async function approve(identifier: string, userId: string) {
      await internalAdapter.createVerificationValue({
        identifier,
        value: JSON.stringify({ type: "authorization_code", userId }),
        expiresAt: new Date(Date.now() + 600_000),
      });
    }

    await approve("alice-code", alice.userId);
    await approve("bob-code", "bob");
    await internalAdapter.createVerificationValue({
      identifier: "opaque",
      value: "not JSON",
      expiresAt: new Date(Date.now() + 600_000),
    });

    await expect(alice.remove()).resolves.toMatchObject({ status: 200 });

    await approve("delayed-code", alice.userId);

    await expect(
      internalAdapter.findVerificationValue("delayed-code")
    ).resolves.toBeNull();
    await expect(
      internalAdapter.findVerificationValue("alice-code")
    ).resolves.toBeNull();
    await expect(
      internalAdapter.findVerificationValue("bob-code")
    ).resolves.not.toBeNull();
    await expect(
      internalAdapter.findVerificationValue("opaque")
    ).resolves.not.toBeNull();
  });

  it("does not delete the profile if D1 receives the request after the deadline", async () => {
    // D1 uses its own clock. Start the Worker far enough in the past that
    // the request reaches SQLite after its sign-in guard has expired.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() - 120_000);
    const alice = await signedIn();

    await expect(alice.remove()).resolves.toMatchObject({ status: 503 });
    await expect(db.select({ id: user.id }).from(user)).resolves.toStrictEqual([
      { id: alice.userId },
    ]);
  });

  it("allows a fresh sign-in once D1 recovers from an outage during deletion", async () => {
    const alice = await signedIn();

    const outage = vi.spyOn(db.$client, "prepare").mockImplementation(() => {
      throw new Error("synthetic D1 outage");
    });

    const failure = await alice.remove();
    outage.mockRestore();

    expect(failure.status).toBe(503);
    await expect(failure.json()).resolves.toMatchObject({
      code: "SIGN_IN_TO_RETRY",
    });

    const retry = await signedIn();

    expect(retry.userId).toBe(alice.userId);
    await expect(retry.remove()).resolves.toMatchObject({ status: 200 });
  });

  it("reports a failed D1 cascade and permits retry after a new sign-in", async () => {
    const alice = await signedIn();
    const tag = await alice.client.tags.create({ name: "Research" });
    await db.$client
      .prepare(`
      CREATE TRIGGER reject_delete BEFORE DELETE ON user_tag
      BEGIN SELECT RAISE(ABORT, 'synthetic cascade failure'); END
    `)
      .run();

    const failure = await alice.remove();

    expect(failure.status).toBe(503);

    const session = await request("get-session", alice.cookie);

    await expect(session.json()).resolves.toBeNull();

    await db.$client.prepare("DROP TRIGGER reject_delete").run();
    const retry = await signedIn();

    expect(retry.userId).toBe(alice.userId);
    await expect(retry.client.tags.list()).resolves.toStrictEqual([tag]);
    await expect(retry.remove()).resolves.toMatchObject({ status: 200 });
  });

  it("erases active and inactive stars, private tags and assignments", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const alice = await signedIn();

    const anotherRepo = {
      ...githubStarredRepo,
      repo: { ...githubStarredRepo.repo, id: 43, node_id: "43" },
    };

    const sponsorships = {
      data: {
        nodes: [githubStarredRepo, anotherRepo].map(({ repo }) => ({
          id: repo.node_id,
          hasSponsorshipsEnabled: false,
        })),
      },
    };

    githubFetch
      .mockResolvedValueOnce(Response.json([githubStarredRepo, anotherRepo]))
      .mockResolvedValueOnce(Response.json(sponsorships))
      .mockResolvedValueOnce(Response.json([anotherRepo]))
      .mockResolvedValueOnce(Response.json(sponsorships));

    await alice.client.stars.sync();
    const tag = await alice.client.tags.create({ name: "Private" });
    await alice.client.tags.assign({ githubRepoId: 42, tagId: tag.id });
    advancePastCooldown();
    await alice.client.stars.sync();

    await expect(
      db
        .select({ active: star.isStarred })
        .from(star)
        .orderBy(star.githubRepoId)
    ).resolves.toStrictEqual([{ active: false }, { active: true }]);

    await expect(alice.remove()).resolves.toMatchObject({ status: 200 });
    await expect(db.select().from(star)).resolves.toStrictEqual([]);
    await expect(db.select().from(starTag)).resolves.toStrictEqual([]);
    await expect(db.select().from(userTag)).resolves.toStrictEqual([]);
  });

  it("rejects an explicit owner and preserves the other account and its private tags", async () => {
    const alice = await signedIn();
    stubSignIn(secondGithub, "bob@example.com");
    const bob = await signedIn();
    const keep = await bob.client.tags.create({ name: "Keep" });

    const forged = await request("delete-account", alice.cookie, {
      sessionId: alice.sessionId,
      userId: bob.userId,
    });

    expect(forged.status).toBe(400);
    await expect(alice.remove()).resolves.toMatchObject({ status: 200 });

    await expect(bob.client.tags.list()).resolves.toStrictEqual([keep]);
    await expect(db.select().from(account)).resolves.toMatchObject([
      { userId: bob.userId },
    ]);
  });

  it("starts a new library when the same GitHub user returns", async () => {
    const alice = await signedIn();
    await alice.client.tags.create({ name: "Private" });

    await expect(alice.remove()).resolves.toMatchObject({ status: 200 });

    stubSignIn();
    const returning = await signedIn();

    expect(returning.userId).not.toBe(alice.userId);
    await expect(returning.client.stars.list({})).resolves.toMatchObject({
      total: 0,
    });
    await expect(returning.client.tags.list()).resolves.toStrictEqual([]);
  });

  it("cannot repopulate the library when a sync finishes after deletion and sign-in", async () => {
    const alice = await signedIn();
    const page = createControlledPromise<Response>();
    githubFetch.mockReturnValueOnce(page);
    githubFetch.mockResolvedValueOnce(Response.json({ data: { nodes: [] } }));

    const sync = alice.client.stars.sync();
    await vi.waitFor(() => {
      expect(githubFetch).toHaveBeenCalledOnce();
    });

    await expect(alice.remove()).resolves.toMatchObject({ status: 200 });

    const returning = await signedIn();
    page.resolve(Response.json([githubStarredRepo]));

    await expect(sync).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(returning.client.stars.list({})).resolves.toMatchObject({
      total: 0,
    });
    await expect(db.select().from(star)).resolves.toStrictEqual([]);
  });
});
