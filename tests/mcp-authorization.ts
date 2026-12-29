import assert from "node:assert/strict";
import { test } from "node:test";

import type { Miniflare, Response as WorkerResponse } from "miniflare";
import { z } from "zod";

import { connectRpc } from "./fixtures/app-session.ts";
import { startWorker } from "./fixtures/app-worker.ts";
import { secondGithub } from "./fixtures/github-oauth.ts";
import {
  answer,
  approve,
  authorize,
  callbackOf,
  callMcp,
  canonical,
  connect,
  days,
  eventually,
  exchange,
  passTime,
  post,
  redeem,
  registerClient,
  renew,
  resource,
  permissionsOf,
  resultOf,
  sessionOf,
  setAgentOptions,
  signInBrowser,
  startAgentWorker,
  tokensOf,
} from "./fixtures/mcp-client.ts";

const legacy = "https://hoshino.fellipeutaka.workers.dev";
const metadataUrl = `${canonical}/.well-known/oauth-protected-resource/mcp`;

const agentPaths = [
  "/mcp",
  "/connect",
  "/settings/confirmations/synthetic",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server/api/auth",
  "/api/auth/oauth2/authorize",
  "/api/auth/oauth2/token",
];

const ownerPaths = [
  "/settings/connections",
  "/api/rpc/connections/activity",
  "/api/rpc/connections/changedRepositories",
  "/api/rpc/connections/undo",
  "/api/rpc/confirmations/approve",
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

/**
 * Read the stored connections of the signed-in user, also ended ones. The site
 * lists only live ones, so nothing else can tell whether cleanup removed any.
 */
async function connections(app: Miniflare, cookie: string) {
  const session = await app.dispatchFetch(`${canonical}/api/auth/get-session`, {
    headers: { cookie },
  });

  const { user } = z
    .object({ user: z.object({ id: z.string() }) })
    .parse(await session.json());

  const db = await app.getD1Database("DB");

  const { results } = await db
    .prepare(
      "SELECT id, client_id AS clientId FROM oauth_consent WHERE user_id = ?"
    )
    .bind(user.id)
    .all();

  return z
    .array(z.object({ id: z.string(), clientId: z.string() }))
    .parse(results);
}

async function connectionOf(app: Miniflare, cookie: string, clientId: string) {
  const current = await connections(app, cookie);

  const connection = current.find(
    (candidate) => candidate.clientId === clientId
  );

  assert.ok(connection);

  return connection.id;
}

async function revokeConnection(app: Miniflare, cookie: string, id: string) {
  const sessionId = (await sessionOf(app, cookie)) ?? "";
  const { connections: site } = connectRpc(app, canonical, cookie);
  await site.revoke({ sessionId, connectionId: id });
}

async function revoke(app: Miniflare, cookie: string, clientId: string) {
  await revokeConnection(
    app,
    cookie,
    await connectionOf(app, cookie, clientId)
  );
}

async function advertisedPermissions(app: Miniflare) {
  const response = await app.dispatchFetch(metadataUrl);

  return z
    .object({ scopes_supported: z.array(z.string()) })
    .parse(await response.json()).scopes_supported;
}

async function assertUnknownClient(
  app: Miniflare,
  clientId: string,
  cookie: string
) {
  const { page } = await authorize(app, clientId, cookie);

  assert.equal(page.searchParams.get("error"), "invalid_client");
}

void test("a client discovers how to authorize from an unauthenticated request", async (t) => {
  const app = await startAgentWorker(t);
  const challenge = await callMcp(app, undefined);

  assert.match(
    challenge.headers.get("www-authenticate") ?? "",
    new RegExp(`resource_metadata="${metadataUrl}"`, "u")
  );

  // Clients request exactly these, and the user can approve nothing else.
  assert.match(
    challenge.headers.get("www-authenticate") ?? "",
    /scope="stars:read stars:read:private tags:read"/u
  );
  await assertRefused(challenge);

  const protectedResource = await app.dispatchFetch(metadataUrl);
  assertPrivate(protectedResource);
  assert.partialDeepStrictEqual(await protectedResource.json(), {
    resource,
    authorization_servers: [`${canonical}/api/auth`],
  });
  assert.deepEqual(await advertisedPermissions(app), [
    "stars:read",
    "stars:read:private",
    "tags:read",
  ]);

  const server = await app.dispatchFetch(
    `${canonical}/.well-known/oauth-authorization-server/api/auth`
  );

  assertPrivate(server);
  const discovery = z.looseObject({}).parse(await server.json());
  assert.doesNotMatch(JSON.stringify(discovery), /introspection|tags:write/u);
  assert.partialDeepStrictEqual(discovery, {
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
  const app = await startAgentWorker(t);

  const { tokens } = await connect(
    app,
    await signInBrowser(app),
    "Synthetic agent"
  );

  const response = await callMcp(app, tokens.access_token, {
    tool: { name: "get_library_summary", arguments: {} },
  });

  assertPrivate(response);
  assert.equal(response.headers.get("mcp-session-id"), null);
  assert.partialDeepStrictEqual(await resultOf(response), {
    structuredContent: { total: 0, visibility: { public: 0 } },
  });
});

void test("a signed-out user signs in and resumes the same request", async (t) => {
  const app = await startAgentWorker(t);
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
  const app = await startAgentWorker(t);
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
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const clientId = await registerClient(app);

  const { verifier, page } = await authorize(app, clientId, cookie, {
    scope: "stars:read stars:read:private tags:read tags:write",
  });

  const tooMuch = await answer(app, page, cookie, {
    accept: true,
    scope: "stars:read openid offline_access",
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

void test("an approval must hold together and stay within the request", async (t) => {
  const app = await startAgentWorker(t, { writes: true });
  const cookie = await signInBrowser(app);

  const { page } = await authorize(app, await registerClient(app), cookie, {
    scope: "stars:read tags:read tags:write",
  });

  async function assertRejected(scope: string | undefined) {
    const response = await answer(app, page, cookie, { accept: true, scope });

    assert.equal(response.status, 400, scope);
    await response.text();
  }

  await Promise.all(
    [
      // Leaving the scope out must not approve everything requested.
      undefined,
      "offline_access",
      "tags:read offline_access",
      "stars:read tags:write offline_access",
      "stars:read stars:read:private offline_access",
      "stars:read",
    ].map(assertRejected)
  );
  assert.deepEqual(await connections(app, cookie), []);
});

void test("asking to manage tags also asks to read them", async (t) => {
  const app = await startAgentWorker(t, { writes: true });
  const cookie = await signInBrowser(app);

  const { page } = await authorize(app, await registerClient(app), cookie, {
    scope: "stars:read tags:write",
  });

  assert.deepEqual(page.searchParams.get("scope")?.split(" ").toSorted(), [
    "offline_access",
    "stars:read",
    "tags:read",
    "tags:write",
  ]);
});

void test("access without public repositories is refused", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const clientId = await registerClient(app);
  const tokens = await approve(app, clientId, cookie, "stars:read tags:read");

  const narrowed = await tokensOf(
    await exchange(app, {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: tokens.refresh_token,
      scope: "tags:read offline_access",
    })
  );

  const response = await callMcp(app, narrowed.access_token);

  assert.equal(response.status, 403);
  assertPrivate(response);
  assert.match(
    response.headers.get("www-authenticate") ?? "",
    /error="insufficient_scope"/u
  );
  await response.text();
});

void test("approving fewer permissions narrows access already issued", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const clientId = await registerClient(app);
  const wide = await approve(app, clientId, cookie, "stars:read tags:read");

  assert.deepEqual(await permissionsOf(app, wide.access_token), [
    "stars:read",
    "tags:read",
  ]);

  await approve(app, clientId, cookie, "stars:read");

  assert.deepEqual(await permissionsOf(app, wide.access_token), ["stars:read"]);

  const renewed = await tokensOf(
    await renew(app, clientId, wide.refresh_token)
  );

  assert.deepEqual(await permissionsOf(app, renewed.access_token), [
    "stars:read",
  ]);
});

void test("managing tags follows the write switch on existing connections", async (t) => {
  const app = await startAgentWorker(t, { writes: true });
  const cookie = await signInBrowser(app);
  const clientId = await registerClient(app);
  const scope = "stars:read tags:read tags:write";
  const all = ["stars:read", "tags:read", "tags:write"];
  const writer = await approve(app, clientId, cookie, scope);
  const reader = await connect(app, cookie);
  const pending = await authorize(app, clientId, cookie, { scope });

  assert.deepEqual(await permissionsOf(app, writer.access_token), all);

  await setAgentOptions(app, { writes: false });

  assert.deepEqual(await permissionsOf(app, writer.access_token), [
    "stars:read",
    "tags:read",
  ]);

  const renewed = await tokensOf(
    await renew(app, clientId, writer.refresh_token)
  );

  assert.deepEqual(await permissionsOf(app, renewed.access_token), [
    "stars:read",
    "tags:read",
  ]);

  // Neither a request signed before the switch nor a new one can grant it.
  const late = await answer(app, pending.page, cookie, {
    accept: true,
    scope: `${scope} offline_access`,
  });

  assert.equal(late.status, 400);
  await late.text();

  const { page } = await authorize(app, clientId, cookie, { scope });

  assert.equal(
    page.searchParams.get("scope"),
    "stars:read tags:read offline_access"
  );

  const advertised = await advertisedPermissions(app);

  assert.ok(!advertised.includes("tags:write"));

  await setAgentOptions(app, { writes: true });

  // Only the user who approved it gets it back, without approving again.
  assert.deepEqual(await permissionsOf(app, renewed.access_token), all);
  assert.deepEqual(await permissionsOf(app, reader.tokens.access_token), [
    "stars:read",
  ]);
});

void test("a known client still needs approval each time it connects", async (t) => {
  const app = await startAgentWorker(t);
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
  const app = await startAgentWorker(t);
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

void test("a request resumed under another account never connects the first one", async (t) => {
  const app = await startAgentWorker(t);
  const personal = await signInBrowser(app);
  const clientId = await registerClient(app);
  const { verifier, page } = await authorize(app, clientId, personal);
  const work = await signInBrowser(app, secondGithub);

  // The page still shows the first account, but the browser changed since.
  const stale = await answer(app, page, work, {
    accept: true,
    sessionId: await sessionOf(app, personal),
  });

  assert.equal(stale.status, 403);
  assert.deepEqual(await connections(app, personal), []);
  assert.deepEqual(await connections(app, work), []);

  // Once the page shows the second account, that account can approve.
  const callback = await callbackOf(
    await answer(app, page, work, { accept: true })
  );

  const tokens = await tokensOf(
    await redeem(app, clientId, verifier, callback.get("code") ?? "")
  );

  await assertConnected(app, tokens.access_token);
  assert.deepEqual(await connections(app, personal), []);
  await connectionOf(app, work, clientId);
});

void test("two owners using the same two clients stay independent", async (t) => {
  const app = await startAgentWorker(t);

  const [laptop, desk, alice, bob] = await Promise.all([
    registerClient(app, "Laptop"),
    registerClient(app, "Desk"),
    signInBrowser(app),
    signInBrowser(app, secondGithub),
  ]);

  const aliceLaptop = await approve(app, laptop, alice);
  const aliceDesk = await approve(app, desk, alice);
  const bobLaptop = await approve(app, laptop, bob);
  const bobDesk = await approve(app, desk, bob);
  const [{ id }] = await connections(app, bob);

  await revokeConnection(app, alice, id);
  await revoke(app, alice, laptop);
  await assertRefused(await callMcp(app, aliceLaptop.access_token));
  await assertNotRenewed(await renew(app, laptop, aliceLaptop.refresh_token));
  await assertConnected(app, aliceDesk.access_token);
  await assertConnected(app, bobLaptop.access_token);

  const removed = await post(
    app,
    "/delete-account",
    { sessionId: await sessionOf(app, alice) },
    alice
  );

  assert.equal(removed.status, 200);
  await assertRefused(await callMcp(app, aliceDesk.access_token));
  await assertConnected(app, bobDesk.access_token);
  await tokensOf(await renew(app, laptop, bobLaptop.refresh_token));

  const remaining = await connections(app, bob);

  assert.equal(remaining.length, 2);
});

void test("codes need the original verifier and work once", async (t) => {
  const app = await startAgentWorker(t);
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
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);

  const { page } = await authorize(app, await registerClient(app), cookie, {
    resource: "https://other.example.org/mcp",
  });

  assert.equal(page.searchParams.get("error"), "invalid_target");
});

void test("browser sessions and agent tokens are not interchangeable", async (t) => {
  const app = await startAgentWorker(t);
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
  const app = await startAgentWorker(t);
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
  const app = await startAgentWorker(t);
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
  const app = await startAgentWorker(t);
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

void test("reconnecting cannot revive a code from a revoked grant in the same session", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);

  async function pending(client: string) {
    const { verifier, page } = await authorize(app, client, cookie);

    const callback = await callbackOf(
      await answer(app, page, cookie, { accept: true })
    );

    return async () =>
      await redeem(app, client, verifier, callback.get("code") ?? "");
  }

  const laptop = await registerClient(app);
  const old = await pending(laptop);
  const desk = await pending(await registerClient(app, "Desk"));
  await revoke(app, cookie, laptop);
  const replacement = await pending(laptop);
  await post(app, "/sign-out", {}, cookie);

  await assertNotRenewed(await old());

  await Promise.all(
    [desk, replacement].map(async (issue) => {
      const tokens = await tokensOf(await issue());
      await assertConnected(app, tokens.access_token);
    })
  );
});

void test("a renewal racing the revocation never leaves usable access", async (t) => {
  const app = await startAgentWorker(t);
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
  const app = await startAgentWorker(t);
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

void test("only 90 days without use end a connection", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const forgotten = await connect(app, cookie, "Forgotten");
  const used = await connect(app, cookie, "Used");

  await passTime(app, days(89));

  const renewed = await tokensOf(
    await renew(app, used.clientId, used.tokens.refresh_token)
  );

  await assertConnected(app, renewed.access_token);
  await passTime(app, days(2));
  await assertRefused(await callMcp(app, forgotten.tokens.access_token));
  await assertNotRenewed(
    await renew(app, forgotten.clientId, forgotten.tokens.refresh_token)
  );

  const again = await tokensOf(
    await renew(app, used.clientId, renewed.refresh_token)
  );

  await assertConnected(app, again.access_token);

  // Approving the same client again starts a new connection.
  const ended = await connectionOf(app, cookie, forgotten.clientId);
  await approve(app, forgotten.clientId, cookie);
  const started = await connectionOf(app, cookie, forgotten.clientId);

  assert.notEqual(started, ended);

  const kept = await connectionOf(app, cookie, used.clientId);
  await approve(app, used.clientId, cookie);
  assert.equal(await connectionOf(app, cookie, used.clientId), kept);
});

void test("a lost renewal can be retried, but later reuse ends the connection", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const { clientId, tokens } = await connect(app, cookie);
  const kept = await connect(app, cookie, "Desk");

  const first = await tokensOf(
    await renew(app, clientId, tokens.refresh_token)
  );

  const retry = await tokensOf(
    await renew(app, clientId, tokens.refresh_token)
  );

  assert.equal(retry.access_token, first.access_token);
  assert.equal(retry.refresh_token, first.refresh_token);

  await passTime(app, 31);
  await assertNotRenewed(await renew(app, clientId, tokens.refresh_token));
  await assertRefused(await callMcp(app, first.access_token));
  await assertNotRenewed(await renew(app, clientId, first.refresh_token));
  await assertConnected(app, kept.tokens.access_token);
});

void test("ended connections, expired tokens and unused clients are removed", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const forgotten = await connect(app, cookie, "Forgotten");
  const used = await connect(app, cookie, "Used");

  await passTime(app, days(60));

  const renewed = await tokensOf(
    await renew(app, used.clientId, used.tokens.refresh_token)
  );

  await passTime(app, days(31));

  const unused = await registerClient(app, "Never approved");

  // Cleanup runs at most hourly in one Worker instance. Start a new one.
  await setAgentOptions(app);
  await registerClient(app, "Newcomer");

  await eventually(async () => {
    const current = await connections(app, cookie);
    assert.deepEqual(
      current.map(({ clientId }) => clientId),
      [used.clientId]
    );
  });

  // The renewed connection still works and still detects a reused token.
  const again = await tokensOf(
    await renew(app, used.clientId, renewed.refresh_token)
  );

  await assertConnected(app, again.access_token);

  // Agents keep their client ID after losing access, so it must still work.
  async function assertKnownClient(clientId: string) {
    const { page } = await authorize(app, clientId, cookie);
    assert.equal(page.pathname, "/connect");

    return page;
  }

  await assertKnownClient(forgotten.clientId);

  const declined = await registerClient(app, "Declined");
  const page = await assertKnownClient(declined);

  await callbackOf(await answer(app, page, cookie, { accept: false }));
  await passTime(app, days(8));
  await setAgentOptions(app);
  await tokensOf(await renew(app, used.clientId, again.refresh_token));
  await eventually(async () => {
    await assertUnknownClient(app, unused, cookie);
  });
  await assertKnownClient(declined);
  await assertKnownClient(forgotten.clientId);

  // Only the live access token and the renewals that detect reuse remain.
  const db = await app.getD1Database("DB");

  const stored = await db
    .prepare(
      `SELECT (SELECT count(*) FROM oauth_access_token) AS access,
              (SELECT count(*) FROM oauth_approval) AS approvals`
    )
    .first();

  assert.deepEqual(stored, { access: 1, approvals: 0 });

  await passTime(app, days(366));
  await setAgentOptions(app);
  await registerClient(app);
  await eventually(async () => {
    await assertUnknownClient(app, forgotten.clientId, cookie);
  });
});

void test("cleanup keeps detecting reuse of old renewals", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const { clientId, tokens } = await connect(app, cookie);

  const renewed = await tokensOf(
    await renew(app, clientId, tokens.refresh_token)
  );

  await passTime(app, days(80));
  await setAgentOptions(app);
  await registerClient(app);
  await eventually(async () => {
    const db = await app.getD1Database("DB");

    // The retry copy of a renewal holds the next token, so it must not stay.
    const row = await db
      .prepare(
        `SELECT count(*) AS copies FROM oauth_refresh_token
         WHERE rotation_replay_response IS NOT NULL`
      )
      .first();

    assert.deepEqual(row, { copies: 0 });
  });

  await assertNotRenewed(await renew(app, clientId, tokens.refresh_token));
  await assertNotRenewed(await renew(app, clientId, renewed.refresh_token));
});

void test("a client can end its own connection", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const { clientId, tokens } = await connect(app, cookie);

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

  // Nothing can use it anymore, so it does not stay for 90 days.
  await passTime(app, days(1));
  await setAgentOptions(app);
  await registerClient(app);
  await eventually(async () => {
    assert.deepEqual(await connections(app, cookie), []);
  });
});

void test("cleanup spares a renewal that has not finished", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const { clientId } = await connect(app, cookie);
  const gone = await connect(app, cookie, "Forgotten");

  await passTime(app, days(1));

  // A renewal retires the old token before it stores the next one.
  const db = await app.getD1Database("DB");
  const now = Date.now() * 1000;

  await db.batch([
    db
      .prepare(
        "UPDATE oauth_refresh_token SET revoked = ?1, rotated_at = ?1 WHERE client_id = ?2"
      )
      .bind(now, clientId),
    db
      .prepare(
        "UPDATE oauth_refresh_token SET expires_at = 1 WHERE client_id = ?"
      )
      .bind(gone.clientId),
  ]);
  await setAgentOptions(app);
  await registerClient(app);
  await eventually(async () => {
    const current = await connections(app, cookie);
    assert.deepEqual(
      current.map((connection) => connection.clientId),
      [clientId]
    );
  });
});

void test("account deletion ends access and a later sign-in does not restore it", async (t) => {
  const app = await startAgentWorker(t);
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
  const app = await startAgentWorker(t);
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

void test("only the OAuth endpoints agents and Hoshino need exist", async (t) => {
  const app = await startAgentWorker(t);
  const cookie = await signInBrowser(app);
  const { clientId } = await connect(app, cookie);

  await Promise.all(
    [
      "get-consents",
      "get-clients",
      `get-client?client_id=${clientId}`,
      "introspect",
      "userinfo",
    ].map(async (endpoint) => {
      const response = await app.dispatchFetch(
        `${canonical}/api/auth/oauth2/${endpoint}`,
        { headers: { cookie } }
      );

      await response.text();
      assert.equal(response.status, 404, endpoint);
    })
  );

  const [{ id }] = await connections(app, cookie);
  const removal = await post(app, "/oauth2/delete-consent", { id }, cookie);
  assert.equal(removal.status, 404);
  assert.equal(await connectionOf(app, cookie, clientId), id);
});

void test("the retired host never serves agent endpoints", async (t) => {
  const app = await startAgentWorker(t);
  const { tokens } = await connect(app, await signInBrowser(app));

  async function assertRetired(path: string) {
    const response = await app.dispatchFetch(legacy + path, {
      headers: { authorization: `Bearer ${tokens.access_token}` },
      redirect: "manual",
    });

    assert.equal(response.status, 410, path);
    assertPrivate(response);
    assert.equal(response.headers.get("location"), null);
    assert.equal(await response.text(), "");
  }

  await Promise.all([...agentPaths, ...ownerPaths].map(assertRetired));
});

void test("agent endpoints do not exist while the feature is off", async (t) => {
  const app = await startWorker(canonical, t);

  async function assertMissing(path: string) {
    const response = await app.dispatchFetch(canonical + path, {
      redirect: "manual",
    });

    assert.equal(response.status, 404, path);
    assertPrivate(response);
    await response.text();
  }

  await Promise.all(agentPaths.map(assertMissing));

  const management = await app.dispatchFetch(
    `${canonical}/settings/connections`
  );

  assert.equal(management.status, 200);
  assertPrivate(management);
  await management.text();

  const registration = await post(app, "/oauth2/register", {
    redirect_uris: ["http://127.0.0.1:1/callback"],
  });

  assert.equal(registration.status, 404);
});
