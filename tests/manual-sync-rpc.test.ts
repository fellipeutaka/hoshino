import { call } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { reset } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { auth } from "#/server/auth.ts";
import { createManualSyncProcedure } from "#/server/router/stars.ts";
import { createGithubStarredRepoSource } from "#/server/stars/manual-sync-adapters.ts";
import type { GithubApiResponse } from "#/server/stars/manual-sync-adapters.ts";
import {
  createManualStarSync,
  GithubReconnectRequiredError,
} from "#/server/stars/manual-sync.ts";
import type {
  ManualStarSync,
  StarRepository,
} from "#/server/stars/manual-sync.ts";

import { sixPageGithub } from "./fixtures/github-stars.ts";
import { advancePastCooldown, useSyncClock } from "./fixtures/sync-cooldown.ts";
import { captureSyncDiagnostics } from "./fixtures/sync-diagnostics.ts";

// Misina captures fetch when the default GitHub client is created at import time.
const githubFetch = vi.hoisted(() => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);

  return fetch;
});

const getSession = vi.spyOn(auth.api, "getSession");
const manualStarSync = vi.fn<ManualStarSync>();

function signIn() {
  const now = new Date("2026-08-20T12:00:00.000Z");
  getSession.mockResolvedValue({
    session: {
      id: "session-123",
      createdAt: now,
      updatedAt: now,
      userId: "user-123",
      expiresAt: new Date("2026-08-21T12:00:00.000Z"),
      token: "session-token",
      ipAddress: null,
      userAgent: null,
    },
    user: {
      id: "user-123",
      createdAt: now,
      updatedAt: now,
      email: "user@example.com",
      emailVerified: false,
      name: "Test User",
      image: null,
    },
  });
}

async function syncWithPageSixFailure(failure: GithubApiResponse) {
  const requests: string[] = [];

  const result = await syncOverHttp(
    createGithubStarredRepoSource(sixPageGithub(requests, failure))
  );

  expect(requests).toHaveLength(6);

  return result;
}

async function syncOverHttp(github = createGithubStarredRepoSource()) {
  const reconcile = vi.fn<StarRepository["reconcile"]>();

  const sync = createManualStarSync({
    account: {
      getAccessToken: async () => await Promise.resolve("server-only-token"),
    },
    github,
    stars: { reconcile },
  });

  const result = await postSync(sync);

  expect(reconcile).not.toHaveBeenCalled();

  return result;
}

async function postSync(sync: ManualStarSync) {
  signIn();

  const handler = new RPCHandler({
    stars: { sync: createManualSyncProcedure(sync) },
  });

  const request = new Request("http://localhost/api/rpc/stars/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });

  const { response } = await handler.handle(request, {
    prefix: "/api/rpc",
    context: { headers: request.headers },
  });

  if (!response) {
    throw new Error("Sync route did not match");
  }

  const body: unknown = await response.json();

  return { status: response.status, body };
}

function expectedRateLimit(
  data: { retryAt?: string; cooldownUntil?: string } = {}
) {
  return {
    status: 429,
    body: {
      json: {
        code: "GITHUB_RATE_LIMITED",
        status: 429,
        defined: true,
        message: "GitHub API rate limit exceeded",
        data,
      },
    },
  };
}

describe("manual sync RPC", () => {
  beforeEach(async () => {
    await reset();
    useSyncClock();
    githubFetch.mockReset();
    getSession.mockReset();
    manualStarSync.mockReset();
    manualStarSync.mockResolvedValue({ count: 1, partial: false });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("preserves HTTP 429 and Retry-After when GitHub sends truncated JSON", async () => {
    githubFetch.mockResolvedValueOnce(
      new Response('{"message":', {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "30" },
      })
    );

    await expect(syncOverHttp()).resolves.toStrictEqual(
      expectedRateLimit({ retryAt: "2030-01-01T00:00:30.000Z" })
    );
    expect(githubFetch).toHaveBeenCalledOnce();
  });

  it("preserves GitHub's retry time and reports a later local cooldown separately", async () => {
    const result = await syncWithPageSixFailure({
      status: 429,
      statusText: "Too Many Requests",
      headers: { "Retry-After": "10" },
      data: null,
    });

    expect(result).toStrictEqual(
      expectedRateLimit({
        retryAt: "2030-01-01T00:00:10.000Z",
        cooldownUntil: "2030-01-01T00:00:30.000Z",
      })
    );
  });

  it("does not extend the local cooldown to GitHub's later retry time", async () => {
    githubFetch.mockResolvedValue(
      new Response(null, {
        status: 429,
        headers: { "Retry-After": "300" },
      })
    );

    await expect(syncOverHttp()).resolves.toStrictEqual(
      expectedRateLimit({ retryAt: "2030-01-01T00:05:00.000Z" })
    );
    await expect(syncOverHttp()).resolves.toMatchObject({
      status: 429,
      body: {
        json: {
          code: "SYNC_COOLDOWN",
          data: { retryAt: "2030-01-01T00:00:30.000Z" },
        },
      },
    });
    expect(githubFetch).toHaveBeenCalledOnce();

    advancePastCooldown();

    await expect(syncOverHttp()).resolves.toStrictEqual(
      expectedRateLimit({ retryAt: "2030-01-01T00:05:30.000Z" })
    );
    expect(githubFetch).toHaveBeenCalledTimes(2);
  });

  it("rejects a truncated successful GitHub page without changing the snapshot", async () => {
    githubFetch.mockResolvedValueOnce(
      new Response('[{"repo":', {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const result = await syncOverHttp();

    expect(result.status).toBe(500);
    expect(githubFetch).toHaveBeenCalledOnce();
  });

  it("returns a defined HTTP 429 without upstream details or guessed timing on page six", async () => {
    const result = await syncWithPageSixFailure({
      status: 429,
      statusText: "Too Many Requests",
      headers: {},
      data: { message: "Sensitive upstream details" },
    });

    expect(result).toStrictEqual(expectedRateLimit());
  });

  it("uses Retry-After on a secondary 403 even with primary quota left", async () => {
    const result = await syncWithPageSixFailure({
      status: 403,
      statusText: "Forbidden",
      headers: {
        "Retry-After": "90",
        "X-RateLimit-Remaining": "100",
        "X-RateLimit-Reset": "1893459600",
      },
      data: null,
    });

    expect(result).toStrictEqual(
      expectedRateLimit({ retryAt: "2030-01-01T00:01:30.000Z" })
    );
  });

  it("reports the primary reset time for a 403 with exhausted quota", async () => {
    const result = await syncWithPageSixFailure({
      status: 403,
      statusText: "Forbidden",
      headers: {
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": "1893459600",
      },
      data: null,
    });

    expect(result).toStrictEqual(
      expectedRateLimit({ retryAt: "2030-01-01T01:00:00.000Z" })
    );
  });

  it.each<Record<string, string>>([
    { "Retry-After": "0" },
    { "Retry-After": "999999999999999999999" },
    { "Retry-After": "1.5" },
    { "Retry-After": "-10" },
    { "Retry-After": "60s" },
    { "Retry-After": "Mon, 31 Dec 2029 23:59:59 GMT" },
    { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1893455999" },
    { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1893459600oops" },
    { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1893459600000" },
    { "X-RateLimit-Remaining": "9", "X-RateLimit-Reset": "1893459600" },
  ])("omits invalid, expired, or unrelated timing %j", async (headers) => {
    const result = await syncWithPageSixFailure({
      status: 429,
      statusText: "Too Many Requests",
      headers,
      data: null,
    });

    expect(result).toStrictEqual(expectedRateLimit());
  });

  it("prefers a valid Retry-After HTTP date to the primary reset time", async () => {
    const result = await syncWithPageSixFailure({
      status: 429,
      statusText: "Too Many Requests",
      headers: {
        "retry-after": "Tue, 01 Jan 2030 00:05:00 GMT",
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": "1893459600",
      },
      data: null,
    });

    expect(result).toStrictEqual(
      expectedRateLimit({ retryAt: "2030-01-01T00:05:00.000Z" })
    );
  });

  it.each<Record<string, string>>([{}, { "Retry-After": "garbage" }])(
    "does not report a permission denial as a rate limit with reset headers and %j",
    async (headers) => {
      const result = await syncWithPageSixFailure({
        status: 403,
        statusText: "Forbidden",
        headers: {
          ...headers,
          "X-RateLimit-Remaining": "23",
          "X-RateLimit-Reset": "1893459600",
        },
        data: { message: "Resource not accessible by integration" },
      });

      expect(result.status).toBeGreaterThanOrEqual(400);
      expect(result.status).not.toBe(429);
      expect(result.body).not.toMatchObject({
        json: { code: "GITHUB_RATE_LIMITED" },
      });
    }
  );

  it.each<Record<string, string | null>>([
    { message: "You have exceeded a secondary rate limit." },
    {
      message: "You have exceeded a secondary rate limit.",
      documentation_url: null,
    },
    {
      message: null,
      documentation_url:
        "https://docs.github.com/rest/using-the-rest-api/rate-limits-for-the-rest-api",
    },
    {
      message: "You have triggered an abuse detection mechanism.",
      documentation_url:
        "https://docs.github.com/rest/using-the-rest-api/rate-limits-for-the-rest-api#about-secondary-rate-limits",
    },
  ])(
    "recognizes a secondary 403 from GitHub error information without using the primary reset",
    async (data) => {
      const result = await syncWithPageSixFailure({
        status: 403,
        statusText: "Forbidden",
        headers: {
          "X-RateLimit-Remaining": "23",
          "X-RateLimit-Reset": "1893459600",
        },
        data,
      });

      expect(result).toStrictEqual(expectedRateLimit());
    }
  );

  it.each([
    { upstream: 503, status: 500, outcome: "service_failure" },
    { upstream: 429, status: 429, outcome: "github_rate_limited" },
  ])(
    "reports a $outcome sync diagnostic without upstream or request details",
    async ({ upstream, status, outcome }) => {
      githubFetch.mockResolvedValueOnce(
        Response.json(
          { message: "alice/private-repo tag:secret" },
          {
            status: upstream,
            headers: { "X-Sensitive": "synthetic-secret" },
          }
        )
      );

      const diagnostics = captureSyncDiagnostics();
      const result = await syncOverHttp();

      expect(result.status).toBe(status);
      expect(diagnostics).toStrictEqual([[{ event: "manual_sync", outcome }]]);
    }
  );

  it("keeps the RPC error and emits only the reconnect_required diagnostic", async () => {
    manualStarSync.mockRejectedValueOnce(new GithubReconnectRequiredError());
    const diagnostics = captureSyncDiagnostics();

    await expect(postSync(manualStarSync)).resolves.toMatchObject({
      status: 412,
      body: { json: { code: "PRECONDITION_FAILED", status: 412 } },
    });
    expect(diagnostics).toStrictEqual([
      [{ event: "manual_sync", outcome: "reconnect_required" }],
    ]);
  });

  it("emits only the local_throttled diagnostic when a second sync hits the cooldown", async () => {
    await expect(postSync(manualStarSync)).resolves.toMatchObject({
      status: 200,
    });

    const diagnostics = captureSyncDiagnostics();

    await expect(postSync(manualStarSync)).resolves.toMatchObject({
      status: 429,
      body: { json: { code: "SYNC_COOLDOWN", status: 429 } },
    });
    expect(manualStarSync).toHaveBeenCalledOnce();
    expect(diagnostics).toStrictEqual([
      [{ event: "manual_sync", outcome: "local_throttled" }],
    ]);
  });

  it("passes the authenticated user to the Manual Star Sync operation", async () => {
    signIn();

    const sync = createManualSyncProcedure(manualStarSync);

    await expect(
      call(sync, undefined, { context: { headers: new Headers() } })
    ).resolves.toStrictEqual({ count: 1, partial: false });

    expect(manualStarSync).toHaveBeenCalledWith("user-123");
  });

  it("returns only the public sync count", async () => {
    signIn();

    const leakingManualStarSync = vi.fn<
      () => Promise<{ accessToken: string; count: number; partial: boolean }>
    >(async () => {
      await Promise.resolve();

      return {
        accessToken: "oauth-secret",
        count: 1,
        partial: false,
      };
    });

    const sync = createManualSyncProcedure(leakingManualStarSync);

    await expect(
      call(sync, undefined, { context: { headers: new Headers() } })
    ).resolves.toStrictEqual({ count: 1, partial: false });
  });

  it("rejects an unauthenticated request before syncing", async () => {
    getSession.mockResolvedValue(null);

    const sync = createManualSyncProcedure(manualStarSync);

    await expect(
      call(sync, undefined, { context: { headers: new Headers() } })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    expect(manualStarSync).not.toHaveBeenCalled();
  });
});
