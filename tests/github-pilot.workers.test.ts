import { applyD1Migrations, reset } from "cloudflare:test";
import {
  inject,
  afterEach,
  beforeEach,
  expect,
  it,
  describe,
  vi,
} from "vitest";

import { db } from "#/db/index.ts";
import pilot from "#/server/pilot/index.ts";

import html from "../pilot/index.html?raw";
import legacy from "../pilot/legacy.sql?raw";
import schema from "../pilot/schema.sql?raw";

const origin = "http://127.0.0.1:8749";

const config = {
  PILOT_HTML: html,
  PILOT_DB: db.$client,
  PILOT_MODE: "oauth",
  PILOT_CLIENT_ID: "development",
  PILOT_CLIENT_SECRET: "synthetic-secret",
  PILOT_KEY: "ab".repeat(32),
};

const upstream = vi.fn<typeof fetch>();

async function json(pending: Promise<Response>) {
  const response = await pending;

  return await response.json();
}

async function expectStatus(pending: Promise<Response>, status: number) {
  await expect(pending).resolves.toMatchObject({ status });
}

function deferred() {
  let release!: () => void;

  // oxlint-disable-next-line promise/avoid-new -- The test controls when a simulated GitHub response arrives.
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });

  return { promise, resolve: release };
}

async function request(
  path: string,
  cookie = "",
  body?: Record<string, string | string[] | number>
) {
  const response = await pilot.fetch(
    new Request(origin + path, {
      method: body ? "POST" : "GET",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    config
  );

  const output =
    JSON.stringify([...response.headers]) + (await response.clone().text());

  expect(output).not.toMatch(/synthetic-secret|credential-|refresh-/u);
  expect(response.headers.get("cache-control")).toBe("no-store");

  return response;
}

function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

function star(id: number, visibility: string | null = "public") {
  return {
    starred_at: "2026-12-26T10:00:00Z",
    repo: {
      id,
      node_id: `node${id}`,
      full_name: `team/repo${id}`,
      language: `lang${id}`,
      private: visibility === "private",
      visibility,
    },
  };
}

const base = "read:user,user:email";

async function complete(path = "/login", session = "", code = "ok") {
  const flow = await begin(path, session);

  return await flow.finish(code);
}

async function begin(path = "/login", session = "") {
  const start = await request(path, session, {});
  const params = new URL(start.headers.get("location") ?? "").searchParams;

  return {
    params,
    finish: async (code = "ok", cookie = session) =>
      await request(
        `/callback?state=${params.get("state")}&${code ? `code=${code}` : "error=access_denied"}`,
        `${cookie}; ${cookies(start)}`
      ),
  };
}

function github() {
  const refreshes: string[] = [];
  const extra: Record<string, string | number | null> = {};

  const state = {
    id: 123,
    scope: base,
    header: base,
    token: "credential-public",
    refreshes,
    rotate: async () => {
      await Promise.resolve();
    },
    extra,
    verifier: "",
    exchanges: 0,
    identities: 0,
    api: (_req: Request): Response | Promise<Response> =>
      new Response(null, { status: 404 }),
  };

  upstream.mockImplementation(async (input, options) => {
    const req = new Request(input, options);
    const path = new URL(req.url).pathname;

    if (path === "/login/oauth/access_token") {
      state.exchanges += 1;
      const params = new URLSearchParams(await req.text());

      if (params.has("refresh_token")) {
        state.refreshes.push(params.get("refresh_token") ?? "");
        await state.rotate();
      }

      state.verifier = params.get("code_verifier") ?? "";

      return Response.json({
        access_token: state.token,
        token_type: "bearer",
        scope: state.scope,
        ...state.extra,
      });
    }

    if (path === "/user") {
      state.identities += 1;

      return Response.json(
        { id: state.id, email: null, login: "alice" },
        { headers: { "X-OAuth-Scopes": state.header } }
      );
    }

    if (path === "/user/emails") {
      return Response.json([
        { primary: true, verified: true, email: "shared@example.org" },
      ]);
    }

    return await state.api(req);
  });

  return state;
}

function holdRefresh(gh: ReturnType<typeof github>) {
  const start = deferred();
  const resume = deferred();
  gh.rotate = async () => {
    start.resolve();

    if (gh.refreshes.length === 1) {
      await resume.promise;
    }
  };

  return { start, resume };
}

async function login() {
  const result = await complete();

  expect(result.status).toBe(303);

  return cookies(result);
}

async function library(session: string) {
  return await json(request("/library", session));
}

function privateGrant(gh: ReturnType<typeof github>) {
  gh.scope = "repo";
  gh.header = "repo";
  gh.token = "credential-private";
}

async function sync(session: string) {
  return await request("/sync", session, {});
}

async function enable(gh: ReturnType<typeof github>, session: string) {
  privateGrant(gh);

  await expectStatus(complete("/enable", session), 303);
}

function mixed(req: Request) {
  if (req.url.endsWith("/graphql")) {
    return Response.json({ data: { nodes: [] } });
  }

  return Response.json([star(1), star(2, "private")]);
}

describe("Local GitHub pilot", () => {
  beforeEach(async () => {
    await reset();
    config.PILOT_MODE = "oauth";

    await config.PILOT_DB.batch(
      schema
        .split(";")
        .filter((s) => s.trim())
        .map((statement) => config.PILOT_DB.prepare(statement))
    );

    vi.stubGlobal("fetch", upstream);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    upstream.mockReset();
    vi.useRealTimers();
  });

  it("fixes ordinary sign-in to the public scopes, with no alternative linking or token routes", async () => {
    await Promise.all(
      [
        "/api/auth/sign-in/social",
        "/api/auth/link-social",
        "/api/auth/get-access-token",
        "/login",
      ].map(async (route) => {
        await expect(
          request(route, "", { scopes: ["repo"] })
        ).resolves.toMatchObject({ ok: false });
      })
    );

    const response = await request("/login", "", {});

    expect(response.status).toBe(303);

    const url = new URL(response.headers.get("location") ?? "");

    expect(url.searchParams.get("scope")).toBe("read:user user:email");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toBeTruthy();
  });

  it("leaves Better Auth sign-in, linking and both token endpoints unavailable even with a live session", async () => {
    const gh = github();
    const session = await login();
    await Promise.all(
      [
        "sign-in/social",
        "link-social",
        "get-access-token",
        "refresh-token",
      ].map(async (route) => {
        await expectStatus(
          request(`/api/auth/${route}`, session, {
            providerId: "github",
            provider: "github",
            scopes: ["repo"],
          }),
          404
        );
      })
    );

    expect(gh.exchanges).toBe(1);
  });

  it("verifies hidden-email identity with S256, consumes state once and invalidates logout immediately", async () => {
    const gh = github();
    const flow = await begin();
    const reply = await flow.finish();

    expect(reply.status).toBe(303);

    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(gh.verifier)
    );

    expect(Buffer.from(digest).toString("base64url")).toBe(
      flow.params.get("code_challenge")
    );
    await expect(flow.finish()).resolves.toMatchObject({ ok: false });
    expect(gh.exchanges).toBe(1);

    const session = cookies(reply);

    await expect(json(request("/library", session))).resolves.toMatchObject({
      githubId: 123,
      privateEnabled: false,
      stars: [],
    });

    await expectStatus(request("/logout", session, {}), 204);
    await expectStatus(request("/library", session), 401);
  });

  it("refuses excess or conflicting public scopes even on a repeat sign-in", async () => {
    const gh = github();
    gh.scope = `${base},repo`;

    await expect(complete()).resolves.toMatchObject({ status: 412 });

    gh.scope = base;
    gh.header = `${base},public_repo`;

    await expectStatus(complete(), 412);
  });

  it("pins optional repo consent to a live session and numeric GitHub account even with shared email", async () => {
    const gh = github();
    const first = await login();
    const second = await login();
    const grant = await begin("/enable", first);

    expect(grant.params.get("scope")).toBe("repo");

    await expectStatus(grant.finish("ok", second), 400);
    await expectStatus(complete("/enable", first, ""), 400);
    await expectStatus(complete("/enable", first), 412);

    privateGrant(gh);
    gh.id = 456;

    await expectStatus(complete("/enable", first), 412);

    await expect(library(second)).resolves.toMatchObject({
      privateEnabled: false,
      githubId: 123,
    });

    gh.id = 123;

    await expectStatus(complete("/enable", first), 303);

    await expect(library(second)).resolves.toMatchObject({
      privateEnabled: true,
      stars: [],
    });
  });

  const next = {
    link: '<https://api.github.com/user/starred?per_page=100&page=2>; rel="next"',
  };

  it.each([
    "bad link; rel=next",
    next.link.replace("next", "last"),
    `${next.link}, ${next.link}`,
    next.link.replace("page=2", "page=3"),
    next.link.replace("page=2", "page=2&page=4"),
    next.link.replace("per_page=100", "per_page=50"),
    next.link.replace("user/starred", "users/other/starred"),
  ])(
    "retains the tagged snapshot on an invalid Link header %s",
    async (link) => {
      const gh = github();
      const session = await login();
      gh.api = mixed;
      await sync(session);
      await request("/tags", session, { id: 1, tags: ["keep"] });
      gh.api = (req) =>
        req.url.endsWith("?per_page=100")
          ? Response.json([star(3)], { headers: { link } })
          : Response.json([]);
      await expectStatus(sync(session), 502);

      await expect(library(session)).resolves.toMatchObject({
        stars: [{ id: 1, tags: ["keep"] }],
      });
    }
  );

  it.each([
    [429, { "retry-after": "75" }, "2026-12-26T10:01:15.000Z"],
    [
      403,
      { "retry-after": "Sat, 26 Dec 2026 10:02:00 GMT" },
      "2026-12-26T10:02:00.000Z",
    ],
    [
      403,
      {
        "retry-after": "-1",
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": "1798279500",
      },
      "2026-12-26T10:05:00.000Z",
    ],
    [429, { "retry-after": "1.5", "x-ratelimit-reset": "1" }, "Try later"],
  ] as const)(
    "reports only reliable retry timing on %i with %j",
    async (status, headers, expected) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-26T10:00:00Z"));
      const gh = github();
      const session = await login();
      gh.api = mixed;
      await sync(session);
      await request("/tags", session, { id: 1, tags: ["keep"] });
      gh.api = (req) =>
        req.url.includes("page=2")
          ? new Response(null, { status, headers })
          : Response.json([star(3)], { headers: next });
      const limited = await sync(session);

      expect(limited.status).toBe(429);
      await expect(limited.text()).resolves.toContain(expected);
      await expect(library(session)).resolves.toMatchObject({
        stars: [{ id: 1, tags: ["keep"] }],
      });
    }
  );

  it("paginates public stars and limits GraphQL to positively public rows, keeping missing nodes unknown", async () => {
    const gh = github();
    const session = await login();
    let query = "";
    gh.api = async (req) => {
      expect(req.headers.get("authorization")).toBe("Bearer credential-public");

      if (req.url.endsWith("/graphql")) {
        query = await req.text();

        return Response.json({
          data: {
            nodes: [{ id: "node1", hasSponsorshipsEnabled: false }, null],
          },
        });
      }

      if (req.url.includes("page=2")) {
        return Response.json([star(5)]);
      }

      expect(req.headers.get("accept")).toBe(
        "application/vnd.github.star+json"
      );

      return Response.json(
        [star(1), star(2, "private"), star(3, "internal"), star(4, null)],
        { headers: next }
      );
    };

    await expect(json(sync(session))).resolves.toMatchObject({
      partial: true,
    });
    expect(query).toContain("node1");
    expect(query).not.toMatch(/node[234]/u);
    await expect(library(session)).resolves.toMatchObject({
      stars: [
        { id: 1, sponsorable: false, starredAt: "2026-12-26T10:00:00Z" },
        { id: 5, sponsorable: null },
      ],
    });
  });

  it("round trips 50-character tags containing commas", async () => {
    const gh = github();
    const session = await login();
    gh.api = mixed;
    await sync(session);
    const label = `one,${"x".repeat(46)}`;
    await expectStatus(
      request("/tags", session, { id: 1, tags: [label] }),
      204
    );
    await expectStatus(
      request("/tags", session, { id: 1, tags: [`${label}x`] }),
      400
    );

    await expect(library(session)).resolves.toMatchObject({
      stars: [{ id: 1, tags: [label] }],
    });
  });

  it("bounds private evidence to 15 minutes and restores hidden assignments only on fresh positive evidence", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const gh = github();
    const session = await login();
    await enable(gh, session);
    gh.api = mixed;

    await expectStatus(sync(session), 200);

    const tag = { id: 2, tags: ["sensitive"] };

    await expectStatus(request("/tags", session, tag), 204);

    const path = "/library?q=repo2&language=lang2&tag=sensitive";

    await expect(json(request(path, session))).resolves.toMatchObject({
      count: 1,
      stars: [{ id: 2, tags: ["sensitive"] }],
    });

    vi.advanceTimersByTime(900_001);

    await expect(library(session)).resolves.toMatchObject({
      evidenceUntil: 0,
      privateEnabled: true,
      languages: ["lang1"],
    });

    await Promise.all(
      [path, "/library", "/export"].map(async (endpoint) => {
        const response = await request(endpoint, session);

        expect(response.ok).toBeTruthy();
        await expect(response.text()).resolves.not.toMatch(
          /lang2|repo2|sensitive/u
        );
      })
    );

    await expectStatus(request("/tags", session, tag), 404);

    gh.api = () => Response.json([]);
    await sync(session);

    await expect(library(session)).resolves.toMatchObject({ stars: [] });

    gh.api = mixed;
    await sync(session);

    await expect(library(session)).resolves.toMatchObject({
      stars: [{ id: 1 }, { id: 2, tags: ["sensitive"] }],
    });
  });

  it("disables locally across sessions before token-only revocation, rejecting pending consent and sync", async () => {
    const gh = github();
    const session = await login();
    const second = await login();
    await enable(gh, session);
    gh.api = mixed;
    await sync(session);
    const pending = await begin("/enable", second);
    const started = deferred();
    const resume = deferred();
    let deleted = "";
    let enriched = false;
    gh.api = async (req) => {
      if (req.method === "DELETE") {
        deleted = `${req.url} ${await req.text()}`;

        return new Response(null, { status: 503 });
      }

      if (req.url.endsWith("/graphql")) {
        enriched = true;
      }

      started.resolve();
      await resume.promise;

      return mixed(req);
    };

    const work = sync(second);
    await started.promise;
    const disable = await request("/disable", session, {});
    resume.resolve();

    await expect(disable.json()).resolves.toStrictEqual({ revoked: false });
    expect(deleted).toBe(
      'https://api.github.com/applications/development/token {"access_token":"credential-private"}'
    );

    await expectStatus(pending.finish(), 400);
    await expectStatus(work, 409);

    expect(enriched).toBeFalsy();

    await expect(library(second)).resolves.toMatchObject({
      privateEnabled: false,
      stars: [{ id: 1 }],
    });

    gh.header = base;
    gh.api = (req) => {
      expect(req.headers.get("authorization")).toBe("Bearer credential-public");

      return mixed(req);
    };

    await expectStatus(sync(session), 200);
  });

  it("preserves the previous snapshot after pagination failure and hides protected rows on masked 404 or revoked credentials", async () => {
    const gh = github();
    const session = await login();
    await enable(gh, session);
    gh.api = mixed;
    await sync(session);
    gh.api = (req) =>
      req.url.includes("page=2")
        ? new Response(null, { status: 503 })
        : Response.json([star(3)], { headers: next });

    await expectStatus(sync(session), 502);

    await expect(library(session)).resolves.toMatchObject({
      stars: [{ id: 1 }, { id: 2 }],
    });

    gh.api = () => new Response(null, { status: 404 });

    await expect(sync(session)).resolves.toMatchObject({ ok: false });
    await expect(library(session)).resolves.toMatchObject({
      stars: [{ id: 1 }],
    });

    gh.api = () => new Response(null, { status: 401 });

    await expectStatus(sync(session), 412);

    await expect(library(session)).resolves.toMatchObject({
      privateEnabled: false,
    });
  });

  it.each([401, 403, 404])(
    "hides protected results after a delayed %i even across tag edits",
    async (status) => {
      const gh = github();
      const session = await login();
      const other = await login();
      await enable(gh, session);
      gh.api = mixed;
      await sync(session);
      const started = deferred();
      const resume = deferred();
      gh.api = async () => {
        started.resolve();
        await resume.promise;

        return new Response(null, { status });
      };

      const work = sync(session);
      await started.promise;
      await expectStatus(
        request("/tags", other, { id: 1, tags: ["keep"] }),
        204
      );
      resume.resolve();

      await expectStatus(work, status === 401 ? 412 : 403);

      await expect(library(other)).resolves.toMatchObject({
        privateEnabled: status !== 401,
        stars: [{ id: 1, tags: ["keep"] }],
        languages: ["lang1"],
      });
    }
  );

  const expiring = {
    refresh_token: "refresh-old",
    expires_in: 10,
    refresh_token_expires_in: 300,
  };

  it("rotates once and replaces all prior refresh material, including when GitHub omits it on reconnect", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const gh = github();
    gh.extra = expiring;
    const session = await login();
    gh.extra = { ...expiring, refresh_token: "refresh-rotated" };
    gh.token = "credential-rotated";
    gh.api = mixed;
    vi.advanceTimersByTime(11_000);

    await expectStatus(sync(session), 200);

    expect(gh.refreshes).toStrictEqual(["refresh-old"]);

    vi.advanceTimersByTime(11_000);
    gh.extra = { error: "bad_refresh_token", access_token: null };

    await expectStatus(sync(session), 412);

    expect(gh.refreshes).toStrictEqual(["refresh-old", "refresh-rotated"]);

    gh.extra = {};
    await login();
    vi.advanceTimersByTime(30_000);

    await expectStatus(sync(session), 200);

    expect(gh.refreshes).toHaveLength(2);
  });

  it("keeps a private refresh exclusive across public sign-in and tag edits and saves the rotated pair", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const gh = github();
    const session = await login();
    gh.extra = expiring;
    await enable(gh, session);
    gh.api = mixed;
    await sync(session);
    vi.advanceTimersByTime(11_000);
    const { start, resume } = holdRefresh(gh);

    const work = sync(session);
    await start.promise;
    gh.scope = base;
    gh.header = base;
    gh.token = "credential-new-public";
    gh.extra = {};
    const other = await login();
    await expectStatus(complete("/login", other), 303);
    await expectStatus(request("/tags", other, { id: 2, tags: ["keep"] }), 204);
    privateGrant(gh);
    gh.token = "credential-next";
    gh.extra = { ...expiring, refresh_token: "refresh-next" };
    const competing = await sync(other);
    resume.resolve();
    await expectStatus(work, 200);

    expect(competing.status).toBe(409);

    vi.advanceTimersByTime(11_000);
    await expectStatus(sync(other), 200);

    expect(gh.refreshes).toStrictEqual(["refresh-old", "refresh-next"]);
    await expect(library(other)).resolves.toMatchObject({
      stars: [{ id: 1 }, { id: 2, tags: ["keep"] }],
    });
  });

  it.each([false, true])(
    "applies late denial only to the checked private credential (new grant %s)",
    async (replace) => {
      const gh = github();
      const session = await login();
      await enable(gh, session);
      gh.api = mixed;
      await sync(session);
      const start = deferred();
      const resume = deferred();
      gh.api = async () => {
        start.resolve();
        await resume.promise;

        return new Response(null, { status: 401 });
      };

      const work = sync(session);
      await start.promise;
      gh.api = mixed;

      if (replace) {
        await enable(gh, session);
        await sync(session);
      } else {
        gh.scope = base;
        gh.header = base;
        await login();
      }

      resume.resolve();
      await expectStatus(work, replace ? 409 : 412);

      await expect(library(session)).resolves.toMatchObject({
        privateEnabled: replace,
        count: replace ? 2 : 1,
      });
    }
  );

  it("never replays a consumed refresh or restores its result after logout", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const gh = github();
    const session = await login();
    const other = await login();
    gh.extra = expiring;
    await enable(gh, session);
    gh.api = mixed;
    await sync(session);
    vi.advanceTimersByTime(11_000);
    const { start, resume } = holdRefresh(gh);

    const delayed = sync(session);
    await start.promise;
    await expectStatus(request("/logout", session, {}), 204);
    const checked = gh.identities;
    resume.resolve();
    await expectStatus(delayed, 409);

    expect(gh.identities).toBe(checked);

    vi.advanceTimersByTime(61_000);
    gh.header = base;
    await expectStatus(sync(other), 200);

    expect(gh.refreshes).toStrictEqual(["refresh-old"]);
    await expect(library(other)).resolves.toMatchObject({
      privateEnabled: false,
      count: 1,
    });
  });

  it("keeps a new private snapshot when an older public refresh returns", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const gh = github();
    gh.extra = expiring;
    const session = await login();
    vi.advanceTimersByTime(11_000);
    const { start, resume } = holdRefresh(gh);

    const work = sync(session);
    await start.promise;
    gh.extra = {};
    await enable(gh, session);
    gh.api = mixed;
    await expectStatus(sync(session), 200);
    gh.header = base;
    gh.scope = base;
    gh.token = "credential-rotated";
    resume.resolve();
    await expectStatus(work, 409);

    await expect(library(session)).resolves.toMatchObject({
      privateEnabled: true,
      count: 2,
    });

    await request("/disable", session, {});
    await expectStatus(sync(session), 200);

    expect(gh.refreshes).toStrictEqual(["refresh-old"]);
  });

  it("serializes refresh across sessions and rejects its late result after disable", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const gh = github();
    const session = await login();
    const other = await login();
    gh.extra = expiring;
    await enable(gh, session);
    vi.advanceTimersByTime(11_000);
    const { start, resume } = holdRefresh(gh);

    const delayed = sync(session);
    await start.promise;
    const competing = await sync(other);
    await request("/disable", other, {});
    const checked = gh.identities;
    resume.resolve();

    await expectStatus(delayed, 409);

    expect(gh.identities).toBe(checked);

    expect(competing.status).toBe(409);
    expect(gh.refreshes).toStrictEqual(["refresh-old"]);
    await expect(library(other)).resolves.toMatchObject({
      privateEnabled: false,
    });
  });

  it("uses a GitHub App user token without OAuth scopes and intersects private stars with installation access", async () => {
    config.PILOT_MODE = "app";
    const gh = github();
    gh.scope = "";
    gh.header = "";
    gh.token = "ghu_credential-app";
    const loginFlow = await begin();

    expect(loginFlow.params.has("scope")).toBeFalsy();

    const session = cookies(await loginFlow.finish());
    const consent = await begin("/enable", session);

    expect(consent.params.has("scope")).toBeFalsy();

    gh.token = "ghu_credential-install";

    await expectStatus(consent.finish(), 303);

    let installations: unknown[] = [];
    gh.api = (req) => {
      const path = new URL(req.url).pathname;

      if (path === "/user/installations") {
        return Response.json({ installations });
      }

      if (path === "/user/installations/91/repositories") {
        return Response.json({ repositories: [{ id: 2 }] });
      }

      return mixed(req);
    };

    await sync(session);

    await expect(library(session)).resolves.toMatchObject({
      stars: [{ id: 1 }],
    });

    installations = [
      {
        id: 91,
        suspended_at: null,
        permissions: { metadata: "read" },
        client_id: config.PILOT_CLIENT_ID,
      },
    ];
    await sync(session);

    await expect(library(session)).resolves.toMatchObject({
      stars: [{ id: 1 }, { id: 2 }],
    });

    installations = [];
    await sync(session);

    await expect(library(session)).resolves.toMatchObject({
      stars: [{ id: 1 }],
    });

    gh.token = "ghs_credential-installation";

    await expectStatus(complete(), 412);
  });

  it("migrates legacy ownership without selecting broad credentials, restoring private tags only after new consent", async () => {
    const db1 = config.PILOT_DB;
    await applyD1Migrations(db1, inject("migrations"));
    await db1.batch([
      db1.prepare(
        "INSERT INTO user(id,name,email) VALUES('original','Alice','shared@example.org')"
      ),
      db1.prepare(
        "INSERT INTO account(id,account_id,user_id,provider_id,access_token,refresh_token,scope,updated_at) VALUES('link','123','original','github','credential-old','refresh-old','repo',1)"
      ),
      db1.prepare(
        "INSERT INTO star(id,user_id,github_repo_id,name,full_name,owner_login,html_url,is_private,is_fork,is_archived,stargazers_count,starred_at) VALUES('old','original',2,'secret','team/secret','team','url',1,0,0,1,1)"
      ),
      db1.prepare(
        "INSERT INTO user_tag(id,user_id,name,normalized_name) VALUES('tag','original','Remember','remember')"
      ),
      db1.prepare(
        "INSERT INTO star_tag(user_id,star_id,tag_id) VALUES('original','old','tag')"
      ),
    ]);
    await db1.prepare(legacy).bind(config.PILOT_CLIENT_ID).run();
    const gh = github();
    gh.api = mixed;
    const session = await login();

    await expect(library(session)).resolves.toMatchObject({
      localId: "original",
      privateEnabled: false,
      stars: [],
    });

    await sync(session);

    await expect(library(session)).resolves.toMatchObject({
      stars: [{ id: 1 }],
    });

    await enable(gh, session);
    await sync(session);

    await expect(library(session)).resolves.toMatchObject({
      stars: [{ id: 1 }, { id: 2, tags: ["Remember"] }],
    });

    gh.id = 456;
    gh.header = base;
    gh.scope = base;

    await expect(library(await login())).resolves.toMatchObject({
      githubId: 456,
      privateEnabled: false,
      stars: [],
    });
  });

  it("offers explicit private consent separately from the public login form", async () => {
    const page = await request("/");

    expect(page.status).toBe(200);

    const text = await page.text();

    expect(text).toContain("Enable private stars");
    expect(text).toContain("write");

    const start = await pilot.fetch(
      new Request(`${origin}/login`, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "",
      }),
      config
    );

    expect(start.status).toBe(303);
  });

  it("prevents account switches during a signed-in public reconnect, even with a shared email", async () => {
    const gh = github();
    const session = await login();
    gh.id = 456;
    const reconnect = await complete("/login", session);

    expect(reconnect.status).toBe(412);
    await expect(library(session)).resolves.toMatchObject({ githubId: 123 });

    gh.id = 123;
    await expectStatus(complete("/login", session), 303);
    const pending = await begin("/enable", session);
    await expectStatus(request("/logout", session, {}), 204);
    await expectStatus(pending.finish(), 400);

    expect(gh.exchanges).toBe(3);
  });

  it("returns browsers to the library on canceled authorization without forwarding callback details", async () => {
    github();
    const session = await login();
    const start = await request("/enable", session, {});
    const params = new URL(start.headers.get("location") ?? "").searchParams;

    const response = await pilot.fetch(
      new Request(
        `${origin}/callback?state=${params.get("state")}&error=access_denied&error_description=private`,
        {
          headers: {
            cookie: `${session}; ${cookies(start)}`,
            accept: "text/html",
          },
        }
      ),
      config
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/?authorization=failed");
    await expect(library(session)).resolves.toMatchObject({
      privateEnabled: false,
    });
  });
});
