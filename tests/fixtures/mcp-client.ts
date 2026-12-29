import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";

import type { Miniflare, Response as WorkerResponse } from "miniflare";
import { z } from "zod";

import { startWorker, workerOptions } from "./app-worker.ts";
import type { AgentOptions, GithubHandler } from "./app-worker.ts";
import { cookies, firstGithub, githubCode } from "./github-oauth.ts";

export const canonical = "https://hoshino.fellipeutaka.com";
export const resource = `${canonical}/mcp`;
const redirectUri = "http://127.0.0.1:8976/callback";
const oauth = `${canonical}/api/auth/oauth2`;

const tokenSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  expires_in: z.number(),
  scope: z.string(),
});

export type Tokens = z.infer<typeof tokenSchema>;

/** Start the built Worker with agent access turned on. */
export async function startAgentWorker(
  t: TestContext,
  options?: Omit<AgentOptions, "mcp">,
  github?: GithubHandler
) {
  return await startWorker(canonical, t, undefined, github, {
    mcp: true,
    ...options,
  });
}

/** Restart the Worker as a new release would, keeping its stored data. */
export async function setAgentOptions(
  app: Miniflare,
  options?: Omit<AgentOptions, "mcp">
) {
  await app.setOptions(
    workerOptions(canonical, undefined, undefined, { mcp: true, ...options })
  );
}

function location(response: WorkerResponse) {
  const target = response.headers.get("location");
  assert.ok(target, `Expected a redirect, got ${response.status}`);

  return new URL(target, canonical);
}

/** Sign in through the simulated GitHub and return the browser's cookies. */
export async function signInBrowser(app: Miniflare, github = firstGithub) {
  const start = await app.dispatchFetch(
    `${canonical}/api/auth/sign-in/social`,
    {
      method: "POST",
      headers: { origin: canonical, "content-type": "application/json" },
      body: JSON.stringify({ provider: "github", callbackURL: "/" }),
    }
  );

  const { url } = z.object({ url: z.url() }).parse(await start.json());

  const callback = await app.dispatchFetch(
    `${canonical}/api/auth/callback/github?${new URLSearchParams({
      code: githubCode(github),
      state: new URL(url).searchParams.get("state") ?? "",
    })}`,
    { headers: { cookie: cookies(start) }, redirect: "manual" }
  );

  assert.equal(callback.headers.get("location"), "/");

  return cookies(callback);
}

export async function sessionOf(app: Miniflare, cookie: string) {
  const response = await app.dispatchFetch(
    `${canonical}/api/auth/get-session`,
    { headers: { cookie } }
  );

  return z
    .object({ session: z.object({ id: z.string() }) })
    .nullable()
    .parse(await response.json())?.session.id;
}

export async function post(
  app: Miniflare,
  path: string,
  body: Record<string, string | boolean | string[] | undefined>,
  cookie = ""
) {
  return await app.dispatchFetch(`${canonical}/api/auth${path}`, {
    method: "POST",
    headers: { origin: canonical, cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "manual",
  });
}

export async function registerClient(app: Miniflare, name = "Test agent") {
  const response = await app.dispatchFetch(`${oauth}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });

  const body: unknown = await response.json();
  assert.ok(response.ok, JSON.stringify(body));

  return z.object({ client_id: z.string() }).parse(body).client_id;
}

/** Start an authorization and return where the browser is sent. */
export async function authorize(
  app: Miniflare,
  clientId: string,
  cookie: string,
  params: Record<string, string> = {}
) {
  const verifier = randomBytes(32).toString("base64url");

  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    state: "synthetic-state",
    scope: "stars:read",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource,
    ...params,
  });

  const response = await app.dispatchFetch(`${oauth}/authorize?${query}`, {
    headers: { cookie, "sec-fetch-mode": "navigate" },
    redirect: "manual",
  });

  return { verifier, page: location(response) };
}

/** Answer as the signed-in user, approving only public repositories by default. */
export async function answer(
  app: Miniflare,
  page: URL,
  cookie: string,
  decision: { accept: boolean; scope?: string; sessionId?: string }
) {
  return await post(
    app,
    "/oauth2/consent",
    {
      sessionId: await sessionOf(app, cookie),
      oauth_query: page.searchParams.toString(),
      ...(decision.accept && { scope: "stars:read offline_access" }),
      ...decision,
    },
    cookie
  );
}

export async function callbackOf(response: WorkerResponse) {
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  const { url } = z.object({ url: z.url() }).parse(body);
  assert.ok(url.startsWith(`${redirectUri}?`), url);

  return new URL(url).searchParams;
}

export async function exchange(app: Miniflare, body: Record<string, string>) {
  return await app.dispatchFetch(`${oauth}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
}

export async function redeem(
  app: Miniflare,
  clientId: string,
  verifier: string,
  code: string
) {
  return await exchange(app, {
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    resource,
  });
}

export async function renew(app: Miniflare, clientId: string, token: string) {
  return await exchange(app, {
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: token,
    resource,
  });
}

export async function tokensOf(response: WorkerResponse) {
  const body: unknown = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));

  return tokenSchema.parse(body);
}

/** Approve a registered client in the browser and redeem the code. */
export async function approve(
  app: Miniflare,
  clientId: string,
  cookie: string,
  scope = "stars:read"
) {
  const { verifier, page } = await authorize(app, clientId, cookie, { scope });

  const callback = await callbackOf(
    await answer(app, page, cookie, {
      accept: true,
      scope: `${scope} offline_access`,
    })
  );

  return await tokensOf(
    await redeem(app, clientId, verifier, callback.get("code") ?? "")
  );
}

/** Register a client, approve it in the browser and redeem the code. */
export async function connect(app: Miniflare, cookie: string, name?: string) {
  const clientId = await registerClient(app, name);

  return { clientId, tokens: await approve(app, clientId, cookie) };
}

/**
 * Tell what a connection may do now from how its tools behave: the summary has
 * a field for each permission to read, and creating a tag names a missing one.
 */
export async function permissionsOf(app: Miniflare, token: string) {
  const { body } = await callTool(app, token, "get_library_summary");

  const { visibility } = z
    .object({ visibility: z.looseObject({}) })
    .parse(body);

  const write = await callMcp(app, token, {
    tool: { name: "create_tag", arguments: {} },
  });

  const reply = await write.text();

  return [
    "stars:read",
    ...("private" in visibility ? ["stars:read:private"] : []),
    ...("topTags" in body ? ["tags:read"] : []),
    ...(reply.includes("invalid_input") ? ["tags:write"] : []),
  ];
}

interface CallOptions {
  headers?: Record<string, string>;
  /** Call this tool instead of listing the available ones. */
  tool?: { name: string; arguments: object };
}

export async function callMcp(
  app: Miniflare,
  token: string | undefined,
  { headers, tool }: CallOptions = {}
) {
  const response = await app.dispatchFetch(resource, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-protocol-version": "2025-06-18",
      ...(token && { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      ...(tool
        ? { method: "tools/call", params: tool }
        : { method: "tools/list" }),
    }),
  });

  assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/u);
  assert.equal(response.headers.get("x-robots-tag"), "noindex");

  return response;
}

/** Read a JSON-RPC result from either response shape Streamable HTTP allows. */
export async function resultOf(response: WorkerResponse) {
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const data = /^data: (?<json>.+)$/mu.exec(text)?.groups?.json ?? text;

  return z
    .object({ result: z.record(z.string(), z.unknown()) })
    .parse(JSON.parse(data)).result;
}

const jsonObjectSchema = z.record(z.string(), z.json());

export type JsonObject = z.infer<typeof jsonObjectSchema>;

const toolResultSchema = z.object({
  content: z.tuple([z.object({ type: z.literal("text"), text: z.string() })]),
  isError: z.boolean().default(false),
  structuredContent: jsonObjectSchema.optional(),
});

/** Call a tool and return what the agent reads: a result or an error. */
export async function callTool(
  app: Miniflare,
  token: string,
  name: string,
  args: JsonObject = {}
) {
  const { content, isError, structuredContent } = toolResultSchema.parse(
    await resultOf(
      await callMcp(app, token, { tool: { name, arguments: args } })
    )
  );

  const body = jsonObjectSchema.parse(JSON.parse(content[0].text));

  // Clients read either one, so they must agree. Only text carries an error,
  // because some clients check structured content against the output schema.
  assert.deepEqual(structuredContent, isError ? undefined : body);

  return { isError, body };
}

const day = 24 * 60 * 60;

export const days = (count: number) => count * day;

// Every stored time that decides whether agent access is still valid or an
// agent's change can still be seen.
const agentTimes = {
  oauth_client: ["created_at", "updated_at", "last_connected_at"],
  oauth_approval: ["created_at", "expires_at"],
  oauth_consent: ["created_at", "updated_at", "last_used_at"],
  oauth_access_token: ["created_at", "expires_at"],
  oauth_refresh_token: [
    "created_at",
    "expires_at",
    "revoked",
    "rotated_at",
    "rotation_replay_expires_at",
  ],
  agent_write_receipt: ["created_at"],
  agent_confirmation: ["created_at", "decided_at"],
  agent_continuation: ["created_at"],
  agent_preview: ["created_at"],
  agent_change: ["created_at", "connected_at", "undone_at"],
};

/**
 * Let time pass for agent connections. Miniflare has no clock control, so move
 * the stored times back instead. Browser sessions stay as they are.
 */
export async function passTime(app: Miniflare, seconds: number) {
  const db = await app.getD1Database("DB");

  await db.batch(
    Object.entries(agentTimes).map(([table, columns]) =>
      db.prepare(
        `UPDATE ${table} SET ${columns
          .map((column) => `${column} = ${column} - ${seconds * 1_000_000}`)
          .join(", ")}`
      )
    )
  );
}

/** Wait for work the Worker finishes after responding. */
export async function eventually(check: () => void | Promise<void>) {
  const deadline = Date.now() + 5000;

  for (;;) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- Each attempt follows the last.
      await check();

      return;
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
    }

    // oxlint-disable-next-line no-await-in-loop -- Pause between attempts.
    await setTimeout(50);
  }
}
