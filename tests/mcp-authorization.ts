import assert from "node:assert/strict";
import { test } from "node:test";

import type { Miniflare, Response as WorkerResponse } from "miniflare";
import { z } from "zod";

import { startWorker } from "./fixtures/app-worker.ts";
import {
  answer,
  authorize,
  callbackOf,
  callMcp,
  canonical,
  connect,
  exchange,
  post,
  redeem,
  registerClient,
  renew,
  resource,
  resultOf,
  sessionOf,
  signInBrowser,
  tokensOf,
} from "./fixtures/mcp-client.ts";

const enabled = { mcp: true };
const legacy = "https://hoshino.fellipeutaka.workers.dev";
const metadataUrl = `${canonical}/.well-known/oauth-protected-resource/mcp`;

const agentPaths = [
  "/mcp",
  "/connect",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server/api/auth",
  "/api/auth/oauth2/authorize",
  "/api/auth/oauth2/get-consents",
];

function assertPrivate(response: WorkerResponse) {
  assert.match(
    response.headers.get("cache-control") ?? "",
    /(?:^|,)\s*no-store\s*(?:,|$)/iu
  );
  assert.equal(response.headers.get("x-robots-tag"), "noindex");
}

async function assertRefused(response: WorkerResponse) {
  assert.equal(response.status, 401);
  assertPrivate(response);
  assert.match(
    response.headers.get("www-authenticate") ?? "",
    /^Bearer .*resource_metadata=/u
  );
  assert.deepEqual(
    Object.keys(z.looseObject({}).parse(await response.json())),
    ["error", "error_description"]
  );
}

async function assertNotRenewed(response: WorkerResponse) {
  const body: unknown = await response.json();
  assert.equal(response.status, 400, JSON.stringify(body));
  assert.partialDeepStrictEqual(body, { error: "invalid_grant" });
}

async function assertConnected(app: Miniflare, token: string) {
  await resultOf(await callMcp(app, token));
}

async function connections(app: Miniflare, cookie: string) {
  const response = await app.dispatchFetch(
    `${canonical}/api/auth/oauth2/get-consents`,
    { headers: { cookie } }
  );

  assert.equal(response.status, 200);
  assertPrivate(response);

  return z
    .array(z.object({ id: z.string(), clientId: z.string() }))
    .parse(await response.json());
}

async function revoke(app: Miniflare, cookie: string, clientId: string) {
  const current = await connections(app, cookie);

  const connection = current.find(
    (candidate) => candidate.clientId === clientId
  );

  assert.ok(connection);

  const response = await post(
    app,
    "/oauth2/delete-consent",
    { id: connection.id },
    cookie
  );

  assert.equal(response.status, 200, await response.text());
}

void test("a client discovers how to authorize from an unauthenticated request", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const challenge = await callMcp(app, undefined);

  assert.match(
    challenge.headers.get("www-authenticate") ?? "",
    new RegExp(`resource_metadata="${metadataUrl}"`, "u")
  );
  await assertRefused(challenge);

  const protectedResource = await app.dispatchFetch(metadataUrl);
  assertPrivate(protectedResource);
  assert.partialDeepStrictEqual(await protectedResource.json(), {
    resource,
    authorization_servers: [`${canonical}/api/auth`],
    scopes_supported: [
      "stars:read",
      "stars:read:private",
      "tags:read",
      "tags:write",
    ],
  });

  const server = await app.dispatchFetch(
    `${canonical}/.well-known/oauth-authorization-server/api/auth`
  );

  assertPrivate(server);
  assert.partialDeepStrictEqual(await server.json(), {
    issuer: `${canonical}/api/auth`,
    authorization_endpoint: `${canonical}/api/auth/oauth2/authorize`,
    token_endpoint: `${canonical}/api/auth/oauth2/token`,
    registration_endpoint: `${canonical}/api/auth/oauth2/register`,
    code_challenge_methods_supported: ["S256"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
  });
});

void test("an approved client completes an authenticated MCP exchange", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);

  const { tokens } = await connect(
    app,
    await signInBrowser(app),
    "Synthetic agent"
  );

  const response = await callMcp(app, tokens.access_token, {
    tool: { name: "get_connection", arguments: {} },
  });

  assertPrivate(response);
  assert.equal(response.headers.get("mcp-session-id"), null);
  assert.partialDeepStrictEqual(await resultOf(response), {
    structuredContent: {
      client: "Synthetic agent",
      permissions: ["stars:read"],
    },
  });
});

void test("a signed-out user signs in and resumes the same request", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const clientId = await registerClient(app);
  const { verifier, page } = await authorize(app, clientId, "");

  assert.equal(page.pathname, "/connect");
  assert.equal(page.searchParams.get("client_id"), clientId);

  const document = await app.dispatchFetch(page.href, { redirect: "manual" });

  assert.equal(document.status, 200);
  assertPrivate(document);
  assert.match(await document.text(), /Connect an agent to Hoshino/u);

  const cookie = await signInBrowser(app);

  const callback = await callbackOf(
    await answer(app, page, cookie, { accept: true })
  );

  assert.equal(callback.get("state"), "synthetic-state");
  assert.equal(callback.get("iss"), `${canonical}/api/auth`);

  const tokens = await tokensOf(
    await redeem(app, clientId, verifier, callback.get("code") ?? "")
  );

  await assertConnected(app, tokens.access_token);
});

void test("denying a request returns access_denied and grants nothing", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const { page } = await authorize(app, await registerClient(app), cookie);

  const callback = await callbackOf(
    await answer(app, page, cookie, { accept: false })
  );

  assert.equal(callback.get("error"), "access_denied");
  assert.equal(callback.get("code"), null);
  assert.deepEqual(await connections(app, cookie), []);
});

void test("the user can approve fewer permissions than the client requested", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const clientId = await registerClient(app);

  const { verifier, page } = await authorize(app, clientId, cookie, {
    scope: "stars:read stars:read:private tags:read tags:write",
  });

  const tooMuch = await answer(app, page, cookie, {
    accept: true,
    scope: "stars:read openid",
  });

  assert.equal(tooMuch.status, 400);

  const callback = await callbackOf(
    await answer(app, page, cookie, {
      accept: true,
      scope: "stars:read tags:read offline_access",
    })
  );

  const tokens = await tokensOf(
    await redeem(app, clientId, verifier, callback.get("code") ?? "")
  );

  assert.equal(tokens.scope, "stars:read tags:read offline_access");

  const wider = await exchange(app, {
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: tokens.refresh_token,
    scope: "stars:read tags:write offline_access",
  });

  assert.equal(wider.status, 400);
  assert.partialDeepStrictEqual(await wider.json(), { error: "invalid_scope" });
});

void test("a known client still needs approval each time it connects", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const { clientId } = await connect(app, cookie);

  const { page } = await authorize(app, clientId, cookie, {
    prompt: "none",
    max_age: "0",
  });

  assert.equal(page.pathname, "/connect");

  const callback = await callbackOf(
    await answer(app, page, cookie, { accept: true })
  );

  assert.ok(callback.get("code"));
});

void test("approval fails after another tab changes the session", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const { page } = await authorize(app, await registerClient(app), cookie);
  const current = await signInBrowser(app);

  const response = await answer(app, page, current, {
    accept: true,
    sessionId: await sessionOf(app, cookie),
  });

  assert.equal(response.status, 403);
  assert.deepEqual(await connections(app, current), []);
});

void test("codes need the original verifier and work once", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const clientId = await registerClient(app);

  const plain = await authorize(app, clientId, cookie, {
    code_challenge_method: "plain",
  });

  assert.equal(plain.page.searchParams.get("error"), "invalid_request");

  const { verifier, page } = await authorize(app, clientId, cookie);

  const callback = await callbackOf(
    await answer(app, page, cookie, { accept: true })
  );

  const code = callback.get("code") ?? "";

  await assertNotRenewed(await redeem(app, clientId, "x".repeat(43), code));

  const tokens = await tokensOf(await redeem(app, clientId, verifier, code));

  await assertConnected(app, tokens.access_token);
  await assertNotRenewed(await redeem(app, clientId, verifier, code));
  // A replayed code means it leaked, so its first tokens stop working too.
  await assertRefused(await callMcp(app, tokens.access_token));
});

void test("tokens cannot be requested for another resource", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);

  const { page } = await authorize(app, await registerClient(app), cookie, {
    resource: "https://other.example.org/mcp",
  });

  assert.equal(page.searchParams.get("error"), "invalid_target");
});

void test("browser sessions and agent tokens are not interchangeable", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const { tokens } = await connect(app, cookie);

  await assertRefused(await callMcp(app, undefined, { headers: { cookie } }));
  await assertRefused(await callMcp(app, "synthetic-github-access"));
  await assertRefused(await callMcp(app, tokens.refresh_token));

  const library = await app.dispatchFetch(`${canonical}/api/library/export`, {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });

  assert.equal(library.status, 401);
});

void test("a connection keeps working and renewing after browser sign-out", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const { clientId, tokens } = await connect(app, cookie);
  const { page } = await authorize(app, await registerClient(app), cookie);
  const sessionId = await sessionOf(app, cookie);
  const signOut = await post(app, "/sign-out", {}, cookie);

  assert.equal(signOut.status, 200);

  // The approval above recorded this session in D1. It must not revive it.
  const late = await answer(app, page, cookie, { accept: true, sessionId });

  assert.equal(late.status, 403);
  await late.text();
  assert.equal(await sessionOf(app, cookie), undefined);
  await assertConnected(app, tokens.access_token);

  const renewed = await tokensOf(
    await renew(app, clientId, tokens.refresh_token)
  );

  assert.notEqual(renewed.refresh_token, tokens.refresh_token);
  await assertConnected(app, renewed.access_token);
});

void test("revocation blocks the next request and renewal of one client only", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const lost = await connect(app, cookie, "Lost laptop");
  const kept = await connect(app, cookie, "Desk");

  await revoke(app, cookie, lost.clientId);

  await assertRefused(await callMcp(app, lost.tokens.access_token));
  await assertNotRenewed(
    await renew(app, lost.clientId, lost.tokens.refresh_token)
  );
  await assertConnected(app, kept.tokens.access_token);
  assert.ok(await sessionOf(app, cookie));
  await tokensOf(await renew(app, kept.clientId, kept.tokens.refresh_token));
});

void test("revocation cancels an approval the client has not redeemed", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const clientId = await registerClient(app);
  const { verifier, page } = await authorize(app, clientId, cookie);

  const callback = await callbackOf(
    await answer(app, page, cookie, { accept: true })
  );

  await revoke(app, cookie, clientId);

  await assertNotRenewed(
    await redeem(app, clientId, verifier, callback.get("code") ?? "")
  );
});

void test("a renewal racing the revocation never leaves usable access", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);

  async function race(name: string) {
    const { clientId, tokens } = await connect(app, cookie, name);

    const [renewal] = await Promise.all([
      renew(app, clientId, tokens.refresh_token),
      revoke(app, cookie, clientId),
    ]);

    const issued = z
      .object({ access_token: z.string(), refresh_token: z.string() })
      .safeParse(await renewal.json());

    if (issued.success) {
      await assertRefused(await callMcp(app, issued.data.access_token));
      await assertNotRenewed(
        await renew(app, clientId, issued.data.refresh_token)
      );
    }

    await assertNotRenewed(await renew(app, clientId, tokens.refresh_token));
  }

  await Promise.all(["One", "Two", "Three", "Four"].map(race));
});

void test("expired access is refused until the client renews it", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const { clientId, tokens } = await connect(app, await signInBrowser(app));

  assert.equal(tokens.expires_in, 15 * 60);

  // Miniflare has no clock control, so age the stored token instead.
  const db = await app.getD1Database("DB");
  await db.prepare("UPDATE oauth_access_token SET expires_at = 1").run();
  await assertRefused(await callMcp(app, tokens.access_token));

  const renewed = await tokensOf(
    await renew(app, clientId, tokens.refresh_token)
  );

  await assertConnected(app, renewed.access_token);
});

void test("a client can end its own connection", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const { clientId, tokens } = await connect(app, await signInBrowser(app));

  const response = await app.dispatchFetch(
    `${canonical}/api/auth/oauth2/revoke`,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: tokens.refresh_token,
        client_id: clientId,
      }).toString(),
    }
  );

  assert.equal(response.status, 200);
  await assertRefused(await callMcp(app, tokens.access_token));
  await assertNotRenewed(await renew(app, clientId, tokens.refresh_token));
});

void test("account deletion ends access and a later sign-in does not restore it", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const { clientId, tokens } = await connect(app, cookie);
  const pending = await registerClient(app);
  const { verifier, page } = await authorize(app, pending, cookie);

  const callback = await callbackOf(
    await answer(app, page, cookie, { accept: true })
  );

  const removed = await post(
    app,
    "/delete-account",
    { sessionId: await sessionOf(app, cookie) },
    cookie
  );

  assert.equal(removed.status, 200);

  async function assertEnded() {
    await assertRefused(await callMcp(app, tokens.access_token));
    await assertNotRenewed(await renew(app, clientId, tokens.refresh_token));

    const code = await redeem(
      app,
      pending,
      verifier,
      callback.get("code") ?? ""
    );

    assert.equal(code.status, 400);
    await code.text();
  }

  await assertEnded();

  const returning = await signInBrowser(app);

  await assertEnded();
  assert.deepEqual(await connections(app, returning), []);
});

void test("the endpoint refuses other sites, sessions and streams", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const cookie = await signInBrowser(app);
  const { tokens } = await connect(app, cookie);

  const foreign = await callMcp(app, tokens.access_token, {
    headers: { origin: "https://example.org" },
  });

  assert.equal(foreign.status, 403);
  await foreign.text();

  const { page } = await authorize(app, await registerClient(app), cookie);

  const forged = await app.dispatchFetch(
    `${canonical}/api/auth/oauth2/consent`,
    {
      method: "POST",
      headers: {
        cookie,
        origin: "https://example.org",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        accept: true,
        oauth_query: page.searchParams.toString(),
        sessionId: await sessionOf(app, cookie),
      }),
    }
  );

  assert.equal(forged.status, 403);
  await forged.text();

  async function assertNoSession(method: string) {
    const response = await app.dispatchFetch(resource, {
      method,
      headers: {
        accept: "text/event-stream",
        authorization: `Bearer ${tokens.access_token}`,
      },
    });

    assert.equal(response.status, 405);
    assertPrivate(response);
    await response.text();
  }

  await Promise.all(["GET", "DELETE"].map(assertNoSession));
});

void test("the retired host never serves agent endpoints", async (t) => {
  const app = await startWorker(canonical, t, undefined, enabled);
  const { tokens } = await connect(app, await signInBrowser(app));

  async function assertRetired(path: string) {
    const response = await app.dispatchFetch(legacy + path, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
      redirect: "manual",
    });

    assert.equal(response.status, 410, path);
    assert.equal(response.headers.get("location"), null);
    assert.equal(await response.text(), "");
  }

  await Promise.all(agentPaths.map(assertRetired));
});

void test("agent endpoints do not exist while the feature is off", async (t) => {
  const app = await startWorker(canonical, t);

  async function assertMissing(path: string) {
    const response = await app.dispatchFetch(canonical + path, {
      redirect: "manual",
    });

    assert.equal(response.status, 404, path);
    await response.text();
  }

  await Promise.all(agentPaths.map(assertMissing));

  const registration = await post(app, "/oauth2/register", {
    redirect_uris: ["http://127.0.0.1:1/callback"],
  });

  assert.equal(registration.status, 404);
});
