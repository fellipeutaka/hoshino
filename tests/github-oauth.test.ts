import { inspect } from "node:util";

import { RPCHandler } from "@orpc/server/fetch";
import type { Account } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { symmetricDecrypt } from "better-auth/crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { env } from "#/config/env.ts";
import { auth, createAuth } from "#/server/auth.ts";
import { createManualSyncProcedure } from "#/server/router/stars.ts";
import {
  createGithubAccountSource,
  createGithubStarredRepoSource,
} from "#/server/stars/manual-sync-adapters.ts";
import {
  createManualStarSync,
  GithubReconnectRequiredError,
} from "#/server/stars/manual-sync.ts";
import type { StarRepository } from "#/server/stars/manual-sync.ts";

const accounts: Account[] = [];
const store = { account: accounts, session: [], user: [], verification: [] };
const testAuth = createAuth({ database: memoryAdapter(store) });

const accessToken = "synthetic-github-access";
const refreshToken = "synthetic-github-refresh";
const rotatedAccess = "rotated-synthetic-access";
const rotatedRefresh = "rotated-synthetic-refresh";
const email = "alice@example.com";
const firstGithub = { id: 123, login: "alice", accessToken, refreshToken };
const secondGithub = {
  id: 456,
  login: "alice-work",
  accessToken: "second-synthetic-access",
  refreshToken: "second-synthetic-refresh",
};

function githubResponse(input: RequestInfo | URL, github = firstGithub) {
  const url = input instanceof Request ? input.url : String(input);
  switch (url) {
    case "https://github.com/login/oauth/access_token": {
      return Response.json({
        access_token: github.accessToken,
        refresh_token: github.refreshToken,
        scope: "repo",
        token_type: "bearer",
      });
    }
    case "https://api.github.com/user": {
      return Response.json({ id: github.id, login: github.login, email });
    }
    case "https://api.github.com/user/emails": {
      return Response.json([{ email, verified: true, primary: true }]);
    }
    default: {
      throw new Error("Unexpected external request");
    }
  }
}

async function decrypt(data: string) {
  return await symmetricDecrypt({ key: env.BETTER_AUTH_SECRET, data });
}

function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

async function expectNoCredentials(response: Response) {
  const output =
    JSON.stringify([...response.headers]) + (await response.clone().text());
  for (const secret of [
    accessToken,
    refreshToken,
    rotatedAccess,
    rotatedRefresh,
    secondGithub.accessToken,
    secondGithub.refreshToken,
    env.GITHUB_CLIENT_SECRET,
    env.BETTER_AUTH_SECRET,
  ]) {
    expect(output).not.toContain(secret);
  }
  expect(cookies(response)).not.toContain("account_data");
}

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

async function request(
  path: string,
  cookie = "",
  body?: Record<string, string>
) {
  const response = await testAuth.handler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        origin: env.BETTER_AUTH_URL,
        "content-type": "application/json",
        cookie,
      },
      body: JSON.stringify(body),
    })
  );
  await expectNoCredentials(response);
  return response;
}

async function callbackRequest() {
  const start = await request("sign-in/social", "", {
    provider: "github",
    callbackURL: "/",
  });
  const { url } = z.object({ url: z.url() }).parse(await start.json());
  const { searchParams } = new URL(url);
  expect(searchParams.get("scope")?.split(" ")).toContain("repo");
  return await request(
    `callback/github?code=test&state=${searchParams.get("state")}`,
    cookies(start)
  );
}

async function signIn() {
  const callback = await callbackRequest();
  expect(callback.headers.get("location")).toBe("/");
  return cookies(callback);
}

async function signInWithTwoGithubAccounts() {
  const firstCookie = await signIn();
  await request("sign-out", firstCookie, {});
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL) =>
      await Promise.resolve(githubResponse(input, secondGithub))
  );
  const secondCookie = await signIn();
  const [first] = store.account;
  expect(store.account).toMatchObject([
    { accountId: "123", userId: first.userId },
    { accountId: "456", userId: first.userId },
  ]);
  return secondCookie;
}

async function syncRequest(cookie: string, expectedAccess = accessToken) {
  const reconcile = vi.fn<StarRepository["reconcile"]>();
  const headers = new Headers({ cookie, "content-type": "application/json" });
  const ok = { status: 200, headers: {}, statusText: "OK" };
  const github = createGithubStarredRepoSource({
    get: async (_, options) => {
      expect(options.headers.Authorization).toBe(`Bearer ${expectedAccess}`);
      return await Promise.resolve({
        ...ok,
        data: [starredRepo(1, false), starredRepo(2, true)],
      });
    },
    post: async (_, _body, options) => {
      expect(options.headers.Authorization).toBe(`Bearer ${expectedAccess}`);
      const nodes = ["1", "2"].map((id) => ({
        id,
        hasSponsorshipsEnabled: false,
      }));
      return await Promise.resolve({ ...ok, data: { data: { nodes } } });
    },
  });
  const sync = createManualSyncProcedure(
    createManualStarSync({
      account: createGithubAccountSource(testAuth),
      github,
      stars: { reconcile },
    })
  );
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
  return { response: result.response, reconcile };
}

describe("GitHub OAuth", () => {
  beforeEach(() => {
    vi.spyOn(auth.api, "getSession").mockImplementation(
      testAuth.api.getSession
    );
    for (const table of Object.values(store)) {
      table.length = 0;
    }
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL) =>
        await Promise.resolve(githubResponse(input))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("encrypts both GitHub credentials when signing in", async () => {
    await signIn();
    const [account] = store.account;
    expect(account.accessToken).not.toContain(accessToken);
    expect(account.refreshToken).not.toContain(refreshToken);
    await expect(decrypt(account.accessToken ?? "")).resolves.toBe(accessToken);
    await expect(decrypt(account.refreshToken ?? "")).resolves.toBe(
      refreshToken
    );
  });

  it("denies token endpoints to a signed-in browser while preserving session lookup and logout", async () => {
    const cookie = await signIn();
    const [account] = store.account;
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
    const [account] = store.account;
    store.account.unshift({
      ...account,
      id: "unrelated",
      userId: "other-user",
      accessToken: "unrelated",
    });
    const { response, reconcile } = await syncRequest(cookie);
    await expect(response.json()).resolves.toStrictEqual({
      json: { count: 2, partial: false },
    });
    expect(reconcile).toHaveBeenCalledWith(
      account.userId,
      [
        expect.objectContaining({ isPrivate: false }),
        expect.objectContaining({ isPrivate: true }),
      ],
      true
    );
  });

  it("requires a reconnect when the user has no GitHub link", async () => {
    const source = createGithubAccountSource(testAuth);
    await expect(source.getAccessToken("unlinked-user")).rejects.toBeInstanceOf(
      GithubReconnectRequiredError
    );
  });

  it("tells users with cleared credentials how to reconnect and reuses their account", async () => {
    const cookie = await signIn();
    const [account] = store.account;
    account.accessToken = null;
    account.refreshToken = null;
    const { response, reconcile } = await syncRequest(cookie);
    expect(response.status).toBe(412);
    await expect(response.json()).resolves.toMatchObject({
      json: {
        message:
          "Sign out and sign in with GitHub again to reconnect your account.",
      },
    });
    expect(reconcile).not.toHaveBeenCalled();

    await request("sign-out", cookie, {});
    const newCookie = await signIn();
    expect(store.account).toMatchObject([
      { id: account.id, userId: account.userId },
    ]);
    const synced = await syncRequest(newCookie);
    expect(synced.response.ok).toBeTruthy();
  });

  it("syncs with the most recently updated connected GitHub account", async () => {
    const cookie = await signInWithTwoGithubAccounts();
    store.account[0].updatedAt = new Date(0);
    const { response } = await syncRequest(cookie, secondGithub.accessToken);
    await expect(response.json()).resolves.toStrictEqual({
      json: { count: 2, partial: false },
    });
  });

  it("breaks ties between equally recent GitHub links by local account ID", async () => {
    const cookie = await signInWithTwoGithubAccounts();
    const [first, second] = store.account;
    first.id = "z-link";
    second.id = "a-link";
    first.updatedAt = second.updatedAt;
    const { response } = await syncRequest(cookie, secondGithub.accessToken);
    expect(response.status).toBe(200);
  });

  it("syncs after reconnecting the second GitHub account linked to the same verified email", async () => {
    const secondCookie = await signInWithTwoGithubAccounts();
    await request("sign-out", secondCookie, {});
    for (const account of store.account) {
      account.accessToken = null;
      account.refreshToken = null;
    }

    const cookie = await signIn();
    // A newer timestamp on the cleared link must not make it eligible.
    store.account[0].updatedAt = new Date(
      store.account[1].updatedAt.getTime() + 1
    );
    const { response } = await syncRequest(cookie, secondGithub.accessToken);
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
    expect(store.account).toHaveLength(0);
  });

  it("refreshes an expired access token on the server and encrypts both rotated credentials", async () => {
    const cookie = await signIn();
    const [account] = store.account;
    account.accessTokenExpiresAt = new Date(0);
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
    vi.stubGlobal("fetch", exchange);
    const { response } = await syncRequest(cookie, rotatedAccess);
    await expect(response.json()).resolves.toStrictEqual({
      json: { count: 2, partial: false },
    });
    const [updated] = store.account;
    await expect(decrypt(updated.accessToken ?? "")).resolves.toBe(
      rotatedAccess
    );
    await expect(decrypt(updated.refreshToken ?? "")).resolves.toBe(
      rotatedRefresh
    );
  });

  it("keeps a failed refresh out of RPC errors and logs", async () => {
    const cookie = await signIn();
    const [account] = store.account;
    account.accessTokenExpiresAt = new Date(0);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockRejectedValue(new Error(`GitHub rejected ${refreshToken}`))
    );
    const { response, reconcile } = await syncRequest(cookie);
    expect(response.ok).toBeFalsy();
    expect(reconcile).not.toHaveBeenCalled();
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
    expect(store.account).toHaveLength(0);
  });
});
