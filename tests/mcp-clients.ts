// Drives the installed Codex and Claude Code against the built Worker. Run it
// with `pnpm run rehearse:mcp`; CI has neither client. Both get a temporary
// home, a simulated GitHub and a stub model, so no account is involved.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";

import { readD1Migrations } from "@cloudflare/vitest-plugin";
import { Miniflare } from "miniflare";
import { chromium } from "playwright-core";
import type { BrowserContext, Page } from "playwright-core";
import { z } from "zod";

import { starred } from "./fixtures/agent-library.ts";
import { startModel } from "./fixtures/agent-model.ts";
import type { ModelCall } from "./fixtures/agent-model.ts";
import { workerOptions } from "./fixtures/app-worker.ts";
import type { AgentOptions } from "./fixtures/app-worker.ts";

const repository = "acme/rocket";

/** All read tools, with arguments that need the synced repository and a catalog tag. */
const readCalls: ModelCall[] = [
  { name: "get_library_summary", arguments: {} },
  { name: "list_filters", arguments: {} },
  { name: "list_tags", arguments: {} },
  {
    name: "search_stars",
    arguments: { filters: { languages: ["TypeScript"], untagged: true } },
  },
  {
    name: "get_star",
    arguments: { repository },
  },
];

const organize: ModelCall[] = [
  {
    name: "create_tag",
    arguments: { name: "Triage", idempotencyKey: "create" },
  },
  {
    name: "assign_tags",
    arguments: {
      repositories: [repository],
      tags: ["Triage", "Reading"],
      idempotencyKey: "add",
    },
  },
  {
    name: "unassign_tags",
    arguments: {
      repositories: [repository],
      tags: ["Reading"],
      idempotencyKey: "remove",
    },
  },
  {
    name: "rename_tag",
    arguments: { tag: "Reading", name: "Books", idempotencyKey: "rename" },
  },
  {
    name: "delete_tag",
    arguments: { tag: "Triage", idempotencyKey: "delete" },
  },
];

const statusTool = "get_confirmation_status";
const firstCalls = [...readCalls, ...organize];
const firstTools = firstCalls.map(({ name }) => name);
const available = [...firstTools, statusTool];

interface Exchange {
  line: string;
  body: string;
  response: string;
}

const hopHeaders = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "host",
  "mf-content-encoding",
  "transfer-encoding",
]);

/** Keep what shows protocol behavior; drop everything that grants access. */
function describe(
  request: { method: string; url: URL; agent: string; version: string },
  body: string,
  status: number
) {
  const { method, url, agent, version } = request;

  const rpc = z
    .object({ method: z.string() })
    .safeParse(body.startsWith("{") ? JSON.parse(body) : null);

  const form = new URLSearchParams(body);

  const detail = [
    rpc.data?.method,
    form.get("grant_type"),
    version && `protocol ${version}`,
  ].filter(Boolean);

  return `${status} ${method} ${url.pathname} ${agent} ${detail.join(", ")}`;
}

/** Serve the built Worker on a local port and record what clients send. */
async function startApp(t: TestContext) {
  const exchanges: Exchange[] = [];
  const proxy = createServer();
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const address = z.object({ port: z.number() }).parse(proxy.address());
  const origin = `http://localhost:${address.port}`;

  const optionsWith = (options?: AgentOptions) =>
    workerOptions(origin, starred(42, repository), undefined, {
      mcp: true,
      ...options,
    });

  const app = new Miniflare(optionsWith());

  proxy.on("request", (incoming, outgoing) => {
    void (async () => {
      const body = await buffer(incoming);
      const url = new URL(incoming.url ?? "/", origin);
      const method = incoming.method ?? "GET";

      const headers = Object.entries(incoming.headers).flatMap<
        [string, string]
      >(([name, value]) =>
        hopHeaders.has(name) || !value ? [] : [[name, String(value)]]
      );

      const response = await app.dispatchFetch(url.href, {
        method,
        headers,
        body: body.length > 0 ? body : undefined,
        redirect: "manual",
      });

      const reply = Buffer.from(await response.arrayBuffer());
      const sent = new Map(headers);

      exchanges.push({
        line: describe(
          {
            method,
            url,
            agent: sent.get("user-agent")?.split(" ")[0] ?? "",
            version: sent.get("mcp-protocol-version") ?? "",
          },
          body.toString(),
          response.status
        ),
        body: body.toString(),
        response: reply.toString(),
      });

      for (const [name, value] of response.headers) {
        if (!hopHeaders.has(name) && name !== "set-cookie") {
          outgoing.setHeader(name, value);
        }
      }

      outgoing.setHeader("set-cookie", response.headers.getSetCookie());
      outgoing.writeHead(response.status).end(reply);
    })();
  });

  t.after(async () => {
    proxy.closeAllConnections();
    proxy.close();
    await app.dispose();
  });

  const db = await app.getD1Database("DB");
  const migrations = await readD1Migrations("./drizzle");
  await db.batch(
    migrations.flatMap(({ queries }) => queries).map((sql) => db.prepare(sql))
  );

  return {
    origin,
    exchanges,
    /** Age every access token past its lifetime. */
    expireTokens: async () => {
      // A restart invalidates earlier handles, so get a new one.
      const current = await app.getD1Database("DB");
      await current
        .prepare("UPDATE oauth_access_token SET expires_at = 1")
        .run();
    },
    /** Restart as another release would, keeping stored data. */
    release: async (options: AgentOptions) => {
      await app.setOptions(optionsWith(options));
    },
  };
}

async function startBrowser(t: TestContext) {
  const browser = await chromium.launch({
    args: [
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    ],
    executablePath: process.env.HOSHINO_TEST_CHROMIUM,
  });

  t.after(async () => {
    await browser.close();
  });

  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route(
    "https://github.com/login/oauth/authorize?*",
    async (route) => {
      const { searchParams } = new URL(route.request().url());
      const callback = new URL(searchParams.get("redirect_uri") ?? "");
      callback.searchParams.set("code", "synthetic-code");
      callback.searchParams.set("state", searchParams.get("state") ?? "");
      await route.fulfill({
        status: 302,
        headers: { location: callback.href },
      });
    }
  );

  return context;
}

/** A home that shares no settings, credentials or keychain with the user. */
function createHome(t: TestContext) {
  const home = mkdtempSync(path.join(tmpdir(), "hoshino-mcp-"));
  t.after(() => {
    rmSync(home, { force: true, recursive: true });
  });

  for (const directory of ["bin", "claude", "codex", "work"]) {
    mkdirSync(path.join(home, directory));
  }

  // `security` reports an empty keychain it cannot write, so clients fall back
  // to a file in this home. `open` never reaches the user's browser.
  for (const [name, script] of [
    ["security", 'case "$1" in find-*) exit 44 ;; *) exit 1 ;; esac'],
    ["open", "exit 1"],
  ]) {
    const file = path.join(home, "bin", name);
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    chmodSync(file, 0o755);
  }

  return home;
}

function clientEnv(home: string) {
  return {
    PATH: `${path.join(home, "bin")}:${process.env.PATH}`,
    HOME: home,
    CODEX_HOME: path.join(home, "codex"),
    CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    HTTPS_PROXY: "http://127.0.0.1:1",
    HTTP_PROXY: "http://127.0.0.1:1",
    NO_PROXY: "localhost,127.0.0.1,::1",
  };
}

type Answer = "Approve" | "Decline" | "Manage";

/** Answer in the browser and return the callback URL the client receives. */
async function answerInBrowser(
  context: BrowserContext,
  url: string,
  answer: Answer
) {
  const page = await context.newPage();
  await page.goto(url);

  const button = page.getByRole("button", {
    name: answer === "Manage" ? "Approve" : answer,
  });

  const signIn = page.getByRole("button", { name: "Sign in with GitHub" });
  await button.or(signIn).waitFor();

  if (await signIn.isVisible()) {
    await signIn.click();
  }

  const callback = page.waitForRequest(
    (request) =>
      request.isNavigationRequest() &&
      new URL(request.url()).pathname === "/callback"
  );

  // Approving a smaller grant must work with either real client.
  if (answer !== "Decline") {
    const tags = page.getByRole("checkbox", { name: "Read tags" });
    await tags.waitFor();
    assert.equal(await tags.isChecked(), false);
    assert.equal(
      await page
        .getByRole("checkbox", { name: "Private repositories" })
        .isChecked(),
      false
    );

    if (answer === "Manage") {
      const manage = page.getByRole("checkbox", { name: "Manage tags" });
      assert.equal(await manage.isChecked(), false);
      await manage.press("Space");
      assert.ok(await tags.isChecked());
    } else {
      await tags.press("Space");
    }
  }

  await button.click();
  const request = await callback;

  return request.url();
}

interface Client {
  command: "claude" | "codex";
  /** How to start it for sign-in. */
  terminal: string[];
  prepare: (setup: { home: string; origin: string; model: string }) => void;
  call: string[];
}

const clients: Client[] = [
  {
    command: "codex",
    terminal: ["codex"],
    // `codex mcp add` opens the default browser. In this temporary config
    // alone, allow the two destructive tools that noninteractive exec skips.
    prepare({ home, origin, model }) {
      writeFileSync(
        path.join(home, "codex", "config.toml"),
        `cli_auth_credentials_store = "file"
mcp_oauth_credentials_store = "file"
model = "synthetic"
model_provider = "synthetic"
[model_providers.synthetic]
name = "synthetic"
base_url = "${model}/v1"
wire_api = "responses"
[mcp_servers.hoshino]
url = "${origin}/mcp"
[mcp_servers.hoshino.tools.unassign_tags]
approval_mode = "approve"
[mcp_servers.hoshino.tools.delete_tag]
approval_mode = "approve"
`
      );
    },
    call: ["exec", "--skip-git-repo-check", "Organize my synthetic library."],
  },
  {
    command: "claude",
    // Claude Code only signs in from a terminal.
    terminal: ["python3", path.resolve("tests/fixtures/terminal.py"), "claude"],
    // The command Connected apps shows.
    prepare({ home, origin }) {
      const command = `mcp add --transport http --scope user hoshino ${origin}/mcp`;

      const added = spawnSync("claude", command.split(" "), {
        cwd: path.join(home, "work"),
        encoding: "utf-8",
        env: clientEnv(home),
      });

      assert.equal(added.status, 0, "Claude Code setup failed");
    },
    call: [
      "-p",
      "Organize my synthetic library.",
      "--allowedTools",
      available.map((name) => `mcp__hoshino__${name}`).join(","),
    ],
  },
];

/** The tools that answered with a result, in the order of the calls. */
function answeredTools(steps: Exchange[]) {
  return steps.flatMap(({ body, response }) => {
    const { data: request } = z
      .object({ params: z.object({ name: z.string() }) })
      .safeParse(body.startsWith("{") ? JSON.parse(body) : null);

    return request &&
      body.includes('"tools/call"') &&
      response.includes('"structuredContent"')
      ? [request.params.name]
      : [];
  });
}

const readTools = readCalls.map(({ name }) => name);

async function approveChanges(
  page: Page,
  origin: string,
  steps: Exchange[],
  results: string
) {
  const pending = z.object({
    result: z.object({
      structuredContent: z.object({
        url: z.url(),
        confirmationId: z.uuid(),
        status: z.literal("pending_confirmation"),
      }),
    }),
  });

  async function approveTool(name: string, label: string) {
    const exchange = steps.find(
      ({ body }) => body.includes('"tools/call"') && body.includes(name)
    );

    assert.ok(exchange);

    const json =
      /^data: (?<json>.+)$/mu.exec(exchange.response)?.groups?.json ??
      exchange.response;

    const { url, confirmationId } = pending.parse(JSON.parse(json)).result
      .structuredContent;

    assert.ok(url === `${origin}/settings/confirmations/${confirmationId}`);
    assert.ok(results.includes(confirmationId));
    await page.goto(url);

    if (name === "delete_tag") {
      await page.getByText(repository).waitFor();
    }

    await page.getByRole("button", { name: label }).press("Enter");
    await page.getByText(/^Approved\./u).waitFor();

    return { name: statusTool, arguments: { confirmationId } };
  }

  return [
    await approveTool("rename_tag", "Approve rename"),
    await approveTool("delete_tag", "Delete tag"),
  ];
}

/** Requests that counted or were refused. Without a token nobody pays. */
const limitedStatuses = (steps: Exchange[]) =>
  steps.flatMap(({ line }) =>
    line.includes(" /mcp ") && !line.startsWith("401")
      ? [Number(line.slice(0, 3))]
      : []
  );

function renewed(steps: Exchange[], status: number) {
  return steps.some(
    ({ line, body }) =>
      line.startsWith(`${status} `) && body.includes("grant_type=refresh_token")
  );
}

for (const { command, terminal, prepare, call } of clients) {
  void test(`${command} uses all eleven tools, recovers after throttling and loses access on revocation and deletion`, async (t) => {
    const home = createHome(t);

    const version = spawnSync(command, ["--version"], {
      cwd: path.join(home, "work"),
      env: clientEnv(home),
      encoding: "utf-8",
    });

    assert.equal(version.status, 0, `Install ${command} to run the rehearsal`);

    const [{ origin, exchanges, expireTokens, release }, context, model] =
      await Promise.all([startApp(t), startBrowser(t), startModel(firstCalls)]);

    t.after(model.stop);
    prepare({ home, origin, model: model.url });

    const env = {
      ...clientEnv(home),
      ANTHROPIC_BASE_URL: model.url,
      ANTHROPIC_API_KEY: "synthetic",
      // Send tools with the first model request instead of deferring them.
      ENABLE_TOOL_SEARCH: "false",
      TERM: "xterm",
    };

    async function run(
      args: string[],
      onOutput?: (output: string, reply: (line: string) => void) => void
    ) {
      const child = spawn(terminal[0], [...terminal.slice(1), ...args], {
        cwd: path.join(home, "work"),
        env,
        timeout: 20_000,
      });

      if (!onOutput) {
        child.stdin.end();
      }

      let output = "";

      const read = (chunk: Buffer) => {
        output += chunk.toString();
        onOutput?.(output, (line) => {
          child.stdin.write(`${line}\r\n`);
        });
      };

      child.stdout.on("data", read);
      child.stderr.on("data", read);
      await once(child, "exit");

      return output;
    }

    async function login(answer: Answer) {
      const answered = new Map<string, Promise<void>>();

      const output = await run(
        ["mcp", "login", "hoshino", "--no-browser"],
        (text, reply) => {
          // Codex asks again after a denial. Links may end in an escape.
          for (const [url] of text.matchAll(
            // oxlint-disable-next-line no-control-regex -- They end the URL.
            /http:\/\/localhost:\d+\/api\/auth\/oauth2\/authorize[^\s\u0007\u001B]+(?=[\s\u0007\u001B])/gu
          )) {
            if (!answered.has(url)) {
              answered.set(
                url,
                answerInBrowser(context, url, answer).then(reply)
              );
            }
          }
        }
      );

      await Promise.all(answered.values());

      return output;
    }

    async function traced(step: string, action: () => Promise<string>) {
      const start = exchanges.length;
      const output = await action();
      const steps = exchanges.slice(start);

      t.diagnostic(step);

      for (const { line } of steps) {
        if (/ \/(?:mcp|\.well-known|api\/auth\/oauth2)/u.test(line)) {
          t.diagnostic(`  ${line}`);
        }
      }

      return { output, steps };
    }

    t.diagnostic(version.stdout.trim());

    const declined = await traced(
      "declined",
      async () => await login("Decline")
    );

    assert.ok(!/Successfully|Authenticated with/u.test(declined.output));

    await release({ writes: true });

    const approved = await traced(
      "approved",
      async () => await login("Manage")
    );

    assert.ok(/Successfully|Authenticated with/u.test(approved.output));

    const registration = exchanges.find(({ line }) =>
      line.includes("/oauth2/register")
    );

    const { redirect_uris: callbacks } = z
      .object({ redirect_uris: z.array(z.url()) })
      .parse(JSON.parse(registration?.body ?? "{}"));

    t.diagnostic(
      `  callback ${callbacks.join(", ").replaceAll(/:\d+/gu, ":<port>")}`
    );

    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole("button", { name: "Sync starred repos" }).click();
    await page.getByText(repository).first().waitFor();
    await page.getByLabel("New tag").fill("Reading");
    await page.getByRole("button", { name: "Add tag", exact: true }).click();
    await page.getByRole("button", { name: "Delete Reading" }).waitFor();

    const first = await traced("tool calls", async () => await run(call));
    assert.deepEqual(answeredTools(first.steps), firstTools);
    const results = model.requests.at(-1) ?? "";
    assert.ok(results.includes("Reading"));
    assert.ok(results.includes(repository));

    // The agent gives the owner a link for each request. Only the owner
    // acts on it. Keep the links and IDs out of the rehearsal transcript.
    const checks = await approveChanges(page, origin, first.steps, results);
    model.plan(checks);

    const confirmed = await traced(
      "owner approvals",
      async () => await run(call)
    );

    assert.deepEqual(answeredTools(confirmed.steps), [statusTool, statusTool]);
    assert.equal(
      confirmed.steps.filter(({ response }) =>
        response.includes('"status":"approved"')
      ).length,
      2
    );
    assert.ok(model.requests.at(-1)?.includes("approved"));

    model.plan(readCalls);
    await page.goto(origin);
    await page.getByRole("button", { name: "Delete Books" }).waitFor();
    await release({ writes: false });

    const limited = await traced(
      "read-only rollback",
      async () => await run(call)
    );

    assert.deepEqual(answeredTools(limited.steps), readTools);
    assert.ok(!model.requests.at(-1)?.includes("assign_tags"));

    // Roll the release back and forward. Nobody signs in again.
    await release({ mcp: false });

    const off = await traced(
      "tool calls while the feature is off",
      async () => await run(call)
    );

    assert.ok(off.steps.some(({ line }) => line.startsWith("404 POST /mcp ")));
    assert.deepEqual(answeredTools(off.steps), []);
    await release({ mcp: true, writes: true });

    const on = await traced(
      "tool calls after the feature is back",
      async () => await run(call)
    );

    assert.deepEqual(answeredTools(on.steps), readTools);

    // Sign out of the browser and age the access token past its lifetime.
    await page.getByRole("button", { name: /Sign out/u }).click();
    await page.getByRole("button", { name: "Sign in with GitHub" }).waitFor();
    await expireTokens();

    model.plan([...readCalls, ...checks]);

    const later = await traced(
      "tool call after sign-out and expiry",
      async () => await run(call)
    );

    assert.ok(renewed(later.steps, 200));
    assert.deepEqual(answeredTools(later.steps), [
      ...readTools,
      statusTool,
      statusTool,
    ]);
    model.plan(readCalls);

    await page.getByRole("button", { name: "Sign in with GitHub" }).click();
    await page.getByRole("button", { name: /Sign out/u }).waitFor();

    // Revoke as the owner does. The page also shows that the agent was used.
    await page.goto(`${origin}/settings/connections`);
    const revoke = page.getByRole("button", { name: /^Revoke /u });
    await revoke.waitFor();
    t.diagnostic("  owner revokes the connection");
    assert.equal(await page.getByText("Not used yet").count(), 0);
    await revoke.click();
    await page.getByRole("button", { name: "Revoke access" }).click();
    await page.getByText(/can no longer access your library/u).waitFor();
    await page.getByText("No agents connected").waitFor();

    const blocked = await traced(
      "tool call after revocation",
      async () => await run(call)
    );

    assert.ok(renewed(blocked.steps, 400));
    assert.deepEqual(answeredTools(blocked.steps), []);

    await release({ mcp: false });
    await page.goto(`${origin}/settings/connections`);

    const deletion = page.getByRole("listitem").filter({
      has: page.getByRole("heading", { name: /Deleted tag “Triage”/u }),
    });

    await deletion.getByRole("button", { name: "Undo" }).press("Enter");
    await deletion.getByText(/“Triage” is back on 1 repository/u).waitFor();
    await release({ mcp: true });

    // Claude Code reuses its client ID here, so revocation must keep it.
    const returned = await traced(
      "approved again after revocation",
      async () => await login("Approve")
    );

    assert.ok(/Successfully|Authenticated with/u.test(returned.output));

    const last = await traced(
      "tool call on the new connection",
      async () => await run(call)
    );

    assert.deepEqual(answeredTools(last.steps), readTools);
    assert.ok(model.requests.at(-1)?.includes("Triage"));

    // Leave room for one whole run and all but the last tool call of the next.
    const perRun = limitedStatuses(last.steps).length;
    const budget = { requests: perRun * 2 - 1, seconds: 20 };
    await release({ readLimits: { connection: [budget], user: [budget] } });

    const within = await traced(
      "tool call within the limit",
      async () => await run(call)
    );

    assert.deepEqual(answeredTools(within.steps), readTools);

    const throttled = await traced(
      "tool call over the limit",
      async () => await run(call)
    );

    const told = model.requests.at(-1) ?? "";
    assert.ok(/Hoshino read limit reached\. Wait \d+ seconds/u.test(told));
    t.diagnostic(
      `  the model reads: ${/[^"]*Hoshino read limit[^"]*"/u.exec(told)?.[0]}`
    );
    assert.equal(limitedStatuses(throttled.steps).at(-1), 429);

    const early = await traced(
      "another run before the limit resets",
      async () => await run(call)
    );

    assert.ok(limitedStatuses(early.steps).every((status) => status === 429));
    assert.deepEqual(answeredTools(early.steps), []);

    const { data } = z
      .object({
        error: z.object({ data: z.object({ retryAt: z.string() }) }),
      })
      .parse(JSON.parse(early.steps.at(-1)?.response ?? "")).error;

    await setTimeout(Date.parse(data.retryAt) - Date.now());

    const recovered = await traced(
      "tool call after waiting",
      async () => await run(call)
    );

    assert.deepEqual(answeredTools(recovered.steps), readTools);

    // The new connection must also stop if the owner leaves Hoshino.
    await page.goto(origin);
    await page.getByRole("button", { name: "Delete account" }).click();
    await page
      .getByRole("button", { name: "Permanently delete account" })
      .click();
    await page.getByRole("button", { name: "Sign in with GitHub" }).waitFor();

    const deleted = await traced(
      "tool call after account deletion",
      async () => await run(call)
    );

    assert.ok(renewed(deleted.steps, 400));
    assert.deepEqual(answeredTools(deleted.steps), []);

    assert.ok(
      !existsSync(path.join(home, "Library", "Keychains")),
      "The client must not create a keychain"
    );
  });
}
