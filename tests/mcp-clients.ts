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
import type { BrowserContext } from "playwright-core";
import { z } from "zod";

import type { AgentLimits } from "#/config/mcp-limits.ts";

import { startModel } from "./fixtures/agent-model.ts";
import { workerOptions } from "./fixtures/app-worker.ts";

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

  const optionsWith = (readLimits?: AgentLimits) =>
    workerOptions(origin, undefined, undefined, { mcp: true, readLimits });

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
    db,
    limitReads: async (readLimits: AgentLimits) => {
      await app.setOptions(optionsWith(readLimits));
    },
  };
}

async function startBrowser(t: TestContext) {
  const browser = await chromium.launch({
    executablePath: process.env.HOSHINO_TEST_CHROMIUM,
  });

  t.after(async () => {
    await browser.close();
  });

  const context = await browser.newContext();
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

type Answer = "Approve" | "Decline";

/** Answer in the browser and return the callback URL the client receives. */
async function answerInBrowser(
  context: BrowserContext,
  url: string,
  answer: Answer
) {
  const page = await context.newPage();
  await page.goto(url);
  const button = page.getByRole("button", { name: answer });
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
    // `codex mcp add` opens a browser on its own, so write its config instead.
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
`
      );
    },
    call: ["exec", "--skip-git-repo-check", "Call get_connection."],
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
        env: {
          PATH: `${path.join(home, "bin")}:${process.env.PATH}`,
          HOME: home,
          CLAUDE_CONFIG_DIR: path.join(home, "claude"),
        },
      });

      assert.equal(added.status, 0, added.stderr);
    },
    call: [
      "-p",
      "Call get_connection.",
      "--allowedTools",
      "mcp__hoshino__get_connection",
    ],
  },
];

function calledTool(steps: Exchange[]) {
  return steps.some(
    ({ body, response }) =>
      body.includes('"tools/call"') &&
      response.includes('"permissions":["stars:read"]')
  );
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
  const version = spawnSync(command, ["--version"], { encoding: "utf-8" });

  void test(
    `${command} connects, renews and loses access on revocation`,
    { skip: version.status === 0 ? false : `${command} is not installed` },
    async (t) => {
      const [{ origin, exchanges, db, limitReads }, context, model] =
        await Promise.all([startApp(t), startBrowser(t), startModel()]);

      t.after(model.stop);
      const home = createHome(t);
      prepare({ home, origin, model: model.url });

      const env = {
        PATH: `${path.join(home, "bin")}:${process.env.PATH}`,
        HOME: home,
        CODEX_HOME: path.join(home, "codex"),
        CLAUDE_CONFIG_DIR: path.join(home, "claude"),
        ANTHROPIC_BASE_URL: model.url,
        ANTHROPIC_API_KEY: "synthetic",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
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

      assert.doesNotMatch(declined.output, /Successfully|Authenticated with/u);

      const approved = await traced(
        "approved",
        async () => await login("Approve")
      );

      assert.match(approved.output, /Successfully|Authenticated with/u);

      const registration = exchanges.find(({ line }) =>
        line.includes("/oauth2/register")
      );

      const { redirect_uris: callbacks } = z
        .object({ redirect_uris: z.array(z.url()) })
        .parse(JSON.parse(registration?.body ?? "{}"));

      t.diagnostic(
        `  callback ${callbacks.join(", ").replaceAll(/:\d+/gu, ":<port>")}`
      );

      const first = await traced("tool call", async () => await run(call));
      assert.ok(calledTool(first.steps), first.output);

      // Sign out of the browser and age the access token past its lifetime.
      const page = await context.newPage();
      await page.goto(origin);
      await page.getByRole("button", { name: /Sign out/u }).click();
      await page.getByRole("button", { name: "Sign in with GitHub" }).waitFor();
      await db.prepare("UPDATE oauth_access_token SET expires_at = 1").run();

      const later = await traced(
        "tool call after sign-out and expiry",
        async () => await run(call)
      );

      assert.ok(renewed(later.steps, 200), later.output);
      assert.ok(calledTool(later.steps), later.output);

      await page.getByRole("button", { name: "Sign in with GitHub" }).click();
      await page.getByRole("button", { name: /Sign out/u }).waitFor();

      // Revoke as the owner does. The page also shows that the agent was used.
      await page.goto(`${origin}/settings/connections`);
      const revoke = page.getByRole("button", { name: /^Revoke /u });
      await revoke.waitFor();
      t.diagnostic(`  ${await revoke.getAttribute("aria-label")}`);
      assert.equal(await page.getByText("Not used yet").count(), 0);
      await revoke.click();
      await page.getByRole("button", { name: "Revoke access" }).click();
      await page.getByText(/can no longer access your library/u).waitFor();
      await page.getByText("No agents connected").waitFor();

      const blocked = await traced(
        "tool call after revocation",
        async () => await run(call)
      );

      assert.ok(renewed(blocked.steps, 400), blocked.output);
      assert.ok(!calledTool(blocked.steps));

      // Claude Code reuses its client ID here, so revocation must keep it.
      const returned = await traced(
        "approved again after revocation",
        async () => await login("Approve")
      );

      assert.match(returned.output, /Successfully|Authenticated with/u);

      const last = await traced(
        "tool call on the new connection",
        async () => await run(call)
      );

      assert.ok(calledTool(last.steps), last.output);

      // Leave room for one whole run and all but the tool call of the next.
      const perRun = limitedStatuses(last.steps).length;
      const budget = { requests: perRun * 2 - 1, seconds: 20 };
      await limitReads({ connection: [budget], user: [budget] });

      const within = await traced(
        "tool call within the limit",
        async () => await run(call)
      );

      assert.ok(calledTool(within.steps), within.output);

      const throttled = await traced(
        "tool call over the limit",
        async () => await run(call)
      );

      const told = model.requests.at(-1) ?? "";
      assert.match(told, /Hoshino read limit reached\. Wait \d+ seconds/u);
      t.diagnostic(
        `  the model reads: ${/[^"]*Hoshino read limit[^"]*"/u.exec(told)?.[0]}`
      );
      assert.equal(limitedStatuses(throttled.steps).at(-1), 429);

      const early = await traced(
        "another run before the limit resets",
        async () => await run(call)
      );

      assert.ok(limitedStatuses(early.steps).every((status) => status === 429));
      t.diagnostic(`  output: ${early.output.trim().slice(-300)}`);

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

      assert.ok(calledTool(recovered.steps), recovered.output);
      assert.ok(
        !existsSync(path.join(home, "Library", "Keychains")),
        "The client must not create a keychain"
      );
    }
  );
}
