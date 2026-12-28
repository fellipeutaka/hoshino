import { inspect } from "node:util";

import { RPCHandler } from "@orpc/server/fetch";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "#/config/env.ts";
import { db } from "#/db/index.ts";
import { account as accounts } from "#/db/schema.ts";
import { sync } from "#/server/router/stars.ts";

import { resetDatabase } from "./fixtures/d1.ts";
import {
  accessToken,
  refreshToken,
  rotatedAccess,
  rotatedRefresh,
  secondGithub,
  decrypt,
  githubResponse,
  request,
  callbackRequest,
  signIn,
  stubSignIn,
  expectNoCredentials,
} from "./fixtures/github-auth.ts";
import { advancePastCooldown } from "./fixtures/sync-cooldown.ts";

// Misina captures fetch when the production GitHub client is imported.
const githubFetch = vi.hoisted(() => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);

  return fetch;
});

function starredRepo(id: number, isPrivate: boolean) {
  return {
    starred_at: "2026-08-20T12:00:00.000Z",
    repo: {
      id,
      node_id: String(id),
      name: `repo-${id}`,
      full_name: `alice/repo-${id}`,
      owner: { login: "alice" },
      description: null,
      html_url: `https://github.com/alice/repo-${id}`,
      language: null,
      private: isPrivate,
      fork: false,
      is_template: false,
      archived: false,
      mirror_url: null,
      stargazers_count: 1,
    },
  };
}

async function signInWithTwoGithubAccounts() {
  const firstCookie = await signIn();
  await request("sign-out", firstCookie, {});
  stubSignIn(secondGithub);
  const secondCookie = await signIn();
  const links = await db.select().from(accounts).orderBy(accounts.accountId);
  const [first] = links;

  expect(links).toMatchObject([
    { accountId: "123", userId: first.userId },
    { accountId: "456", userId: first.userId },
  ]);

  return secondCookie;
}

async function syncRequest(cookie: string, expectedAccess = accessToken) {
  const headers = new Headers({ cookie, "content-type": "application/json" });
  githubFetch.mockImplementation(async (input) => {
    const upstream = new Request(input);

    expect(upstream.headers.get("Authorization")).toBe(
      `Bearer ${expectedAccess}`
    );

    if (upstream.method === "GET") {
      return await Promise.resolve(
        Response.json([starredRepo(1, false), starredRepo(2, true)])
      );
    }

    const nodes = ["1", "2"].map((id) => ({
      id,
      hasSponsorshipsEnabled: false,
    }));

    return await Promise.resolve(Response.json({ data: { nodes } }));
  });
  const handler = new RPCHandler({ sync });

  const result = await handler.handle(
    new Request(`${env.BETTER_AUTH_URL}/sync`, {
      method: "POST",
      headers,
      body: "{}",
    }),
    { context: { headers } }
  );

  if (!result.matched) {
    throw new Error("Sync route missing");
  }

  await expectNoCredentials(result.response);

  return result.response;
}

const exchange = async (_input: RequestInfo | URL, init: RequestInit) => {
  if (
    !(init.body instanceof URLSearchParams) ||
    init.body.get("refresh_token") !== refreshToken
  ) {
    throw new Error("Wrong refresh token");
  }

  return await Promise.resolve(
    Response.json({
      access_token: rotatedAccess,
      refresh_token: rotatedRefresh,
      expires_in: 3600,
    })
  );
};

describe("GitHub OAuth", () => {
  beforeEach(async () => {
    await resetDatabase();
    githubFetch.mockReset();
    stubSignIn();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("encrypts both GitHub credentials when signing in", async () => {
    await signIn();
    const [account] = await db.query.account.findMany();

    expect(account.accessToken).not.toContain(accessToken);
    expect(account.refreshToken).not.toContain(refreshToken);
    await expect(decrypt(account.accessToken ?? "")).resolves.toBe(accessToken);
    await expect(decrypt(account.refreshToken ?? "")).resolves.toBe(
      refreshToken
    );
  });

  it("denies token endpoints to a signed-in browser while preserving session lookup and logout", async () => {
    const cookie = await signIn();
    const [account] = await db.query.account.findMany();
    const session = await request("get-session", cookie);

    await expect(session.json()).resolves.toMatchObject({
      user: { id: account.userId },
    });

    const list = await request("list-accounts", cookie);

    await expect(list.json()).resolves.toMatchObject([{ id: account.id }]);

    const body = { accountId: account.id };

    const responses = await Promise.all([
      request("get-access-token", cookie, body),
      request("refresh-token", cookie, body),
      request("get-access-token/?extra=1", cookie, body),
      request("refresh-token?extra=1", cookie, body),
    ]);

    expect(responses.map(({ status }) => status)).toStrictEqual([
      404, 404, 404, 404,
    ]);

    const logout = await request("sign-out", cookie, {});

    expect(logout.ok).toBeTruthy();

    const revoked = await request("get-session", cookie);

    await expect(revoked.json()).resolves.toBeNull();
  });

  it("syncs public and private stars with the signed-in user's encrypted account", async () => {
    const cookie = await signIn();
    const [account] = await db.query.account.findMany();
    const response = await syncRequest(cookie);

    await expect(response.json()).resolves.toStrictEqual({
      json: { count: 2, partial: false },
    });
    await expect(db.query.star.findMany()).resolves.toMatchObject([
      { userId: account.userId, isPrivate: false },
      { userId: account.userId, isPrivate: true },
    ]);
    await expect(db.query.account.findFirst()).resolves.toStrictEqual(account);
  });

  it("requires a reconnect when the user has no GitHub link", async () => {
    const cookie = await signIn();
    await db.delete(accounts);
    const response = await syncRequest(cookie);

    expect(response.status).toBe(412);
    expect(githubFetch).not.toHaveBeenCalled();
  });

  it("tells users with cleared credentials how to reconnect and reuses their account", async () => {
    const cookie = await signIn();
    const [account] = await db.query.account.findMany();
    await db.update(accounts).set({ accessToken: null, refreshToken: null });
    const response = await syncRequest(cookie);

    expect(response.status).toBe(412);
    await expect(response.json()).resolves.toMatchObject({
      json: {
        message:
          "Sign out and sign in with GitHub again to reconnect your account.",
      },
    });
    expect(githubFetch).not.toHaveBeenCalled();

    await request("sign-out", cookie, {});
    const newCookie = await signIn();

    await expect(db.query.account.findMany()).resolves.toMatchObject([
      { id: account.id, userId: account.userId },
    ]);

    // Reconnecting does not reset the user's manual sync cooldown.
    advancePastCooldown();
    const synced = await syncRequest(newCookie);

    expect(synced.ok).toBeTruthy();
  });

  it("syncs with the most recently updated connected GitHub account", async () => {
    const cookie = await signInWithTwoGithubAccounts();
    await db
      .update(accounts)
      .set({ updatedAt: new Date(0) })
      .where(eq(accounts.accountId, "123"));
    const response = await syncRequest(cookie, secondGithub.accessToken);

    await expect(response.json()).resolves.toStrictEqual({
      json: { count: 2, partial: false },
    });
  });

  it("breaks ties between equally recent GitHub links by local account ID", async () => {
    const cookie = await signInWithTwoGithubAccounts();
    await db
      .update(accounts)
      .set({ id: "z-link", updatedAt: new Date(0) })
      .where(eq(accounts.accountId, "123"));
    await db
      .update(accounts)
      .set({ id: "a-link", updatedAt: new Date(0) })
      .where(eq(accounts.accountId, "456"));
    const response = await syncRequest(cookie, secondGithub.accessToken);

    expect(response.status).toBe(200);
  });

  it("syncs after reconnecting the second GitHub account linked to the same verified email", async () => {
    const secondCookie = await signInWithTwoGithubAccounts();
    await request("sign-out", secondCookie, {});
    await db.update(accounts).set({ accessToken: null, refreshToken: null });

    const cookie = await signIn();
    // A newer timestamp on the cleared link must not make it eligible.
    await db
      .update(accounts)
      .set({ updatedAt: new Date(Date.now() + 1000) })
      .where(eq(accounts.accountId, "123"));
    const response = await syncRequest(cookie, secondGithub.accessToken);

    await expect(response.json()).resolves.toStrictEqual({
      json: { count: 2, partial: false },
    });
  });

  it("does not log or redirect with a token exchange error body", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          error: "bad_verification_code",
          error_description: `${accessToken} ${refreshToken}`,
        })
      )
    );
    const callback = await callbackRequest();

    expect(callback.headers.get("location")).toContain("error=");
    expect(inspect(log.mock.calls)).not.toContain(accessToken);
    expect(inspect(log.mock.calls)).not.toContain(refreshToken);
    await expect(db.query.account.findMany()).resolves.toHaveLength(0);
  });

  it("refreshes an expired access token on the server and encrypts both rotated credentials", async () => {
    const cookie = await signIn();
    await db.update(accounts).set({ accessTokenExpiresAt: new Date(1) });
    vi.stubGlobal("fetch", exchange);
    const response = await syncRequest(cookie, rotatedAccess);

    await expect(response.json()).resolves.toStrictEqual({
      json: { count: 2, partial: false },
    });

    const [updated] = await db.query.account.findMany();

    await expect(decrypt(updated.accessToken ?? "")).resolves.toBe(
      rotatedAccess
    );
    await expect(decrypt(updated.refreshToken ?? "")).resolves.toBe(
      rotatedRefresh
    );
  });

  it("keeps a failed refresh out of RPC errors and logs", async () => {
    const cookie = await signIn();
    await db.update(accounts).set({ accessTokenExpiresAt: new Date(1) });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockRejectedValue(new Error(`GitHub rejected ${refreshToken}`))
    );
    const response = await syncRequest(cookie);

    expect(response.ok).toBeFalsy();
    expect(githubFetch).not.toHaveBeenCalled();
    expect(inspect(log.mock.calls)).not.toContain(refreshToken);
  });

  it("keeps provider request failures out of the callback response and logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (
        (input instanceof Request ? input.url : String(input)).endsWith("/user")
      ) {
        throw new Error(`request failed with Bearer ${accessToken}`);
      }

      return await Promise.resolve(githubResponse(input));
    });
    const callback = await callbackRequest();

    expect(callback.headers.get("location")).toContain("error=");
    expect(inspect(log.mock.calls)).not.toContain(accessToken);
    await expect(db.query.account.findMany()).resolves.toHaveLength(0);
  });
});
