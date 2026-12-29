// What has to hold before agents can read anyone's library in production. The
// other suites check each feature. These check the release as a whole.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";

import type { Response as WorkerResponse } from "miniflare";
import { z } from "zod";

import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import { signIn, syncAfterCooldown } from "./fixtures/app-session.ts";
import { githubCode, secondGithub } from "./fixtures/github-oauth.ts";
import {
  approve,
  callMcp,
  canonical,
  days,
  eventually,
  passTime,
  post,
  registerClient,
  renew,
  resultOf,
  sessionOf,
  tokensOf,
} from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

const readTools = [
  "get_library_summary",
  "get_star",
  "list_filters",
  "list_tags",
  "search_stars",
];

const secret = { private: true, visibility: "private" };

function assertPrivate(response: WorkerResponse) {
  assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/u);
  assert.equal(response.headers.get("x-robots-tag"), "noindex");
}

/**
 * A library with one repository for each kind of access, each with a tag of its
 * own. Every name is unique, so finding one in an answer shows where it leaked.
 */
async function startMixedLibrary(
  ...[t, options]: Parameters<typeof startLibraryWorker>
) {
  const worker = await startLibraryWorker(t, options);

  const kept = [
    starred(1, "acme/open"),
    starred(2, "vault/plans", { ...secret, description: "Merger notes" }),
    starred(3, "corp/payroll", { private: true, visibility: "internal" }),
    starred(4, "ghost/unverified", { visibility: undefined }),
  ];

  const owner = await worker.alice(...kept, starred(5, "gone/unstarred"));

  for (const [index, name] of [
    "Reading",
    "Acquisition",
    "Salaries",
    "Rumors",
    "Regrets",
  ].entries()) {
    // oxlint-disable-next-line no-await-in-loop -- Creation order sets no ties.
    const tag = await owner.rpc.tags.create({ name });
    // oxlint-disable-next-line no-await-in-loop -- As above.
    await owner.rpc.tags.assign({ githubRepoId: index + 1, tagId: tag.id });
  }

  await owner.rpc.tags.create({ name: "Unused" });
  owner.star(...kept);
  await syncAfterCooldown(owner.rpc);

  return { ...worker, owner };
}

const privateFacts = /plans|vault|Merger/u;
const tagNames = /Reading|Acquisition|Salaries|Rumors|Regrets|Unused/u;
const neverShared = /payroll|corp|unverified|ghost|unstarred|gone/u;

void test("each permission opens exactly what it names, across every tool", async (t) => {
  const logs: string[] = [];

  const { app, owner, requests } = await startMixedLibrary(t, {
    onLog: (message) => {
      logs.push(message);
    },
  });

  const before = await owner.rpc.tags.list();
  logs.length = 0;
  requests.length = 0;

  // Everything an agent could send, whether or not it is allowed to.
  const calls: [string, JsonObject][] = [
    ["get_library_summary", {}],
    ["list_filters", {}],
    ["list_tags", {}],
    ...[1, 2, 3, 4, 5].map((repository): [string, JsonObject] => [
      "get_star",
      { repository, mode: "full" },
    ]),
    ["search_stars", { mode: "full" }],
    ["search_stars", { filters: { visibility: "private" } }],
    ["search_stars", { filters: { untagged: true } }],
    ["search_stars", { filters: { tags: ["Salaries"] } }],
    ["search_stars", { filters: { tags: ["No such tag"] } }],
    ["search_stars", { cursor: "invalid" }],
    ["create_tag", { name: "Written", idempotencyKey: "key" }],
    [
      "assign_tags",
      {
        assignments: [{ repository: 1, tags: ["Unused"] }],
        idempotencyKey: "key",
      },
    ],
    ["unassign_tags", {}],
    ["rename_tag", { tag: "Reading", name: "Changed", idempotencyKey: "key" }],
    ["delete_tag", { tag: "Reading", idempotencyKey: "key" }],
    ["get_confirmation_status", { confirmationId: "unknown" }],
  ];

  async function answersTo(scope: string) {
    const token = await owner.connect(scope);
    const listing = await callMcp(app, token);
    assertPrivate(listing);

    const { tools } = z
      .object({ tools: z.array(z.looseObject({ name: z.string() })) })
      .parse(await resultOf(listing));

    assert.deepEqual(tools.map(({ name }) => name).toSorted(), readTools);
    assert.doesNotMatch(
      JSON.stringify(tools),
      /assign_tags|create_tag|rename_tag|delete_tag|get_confirmation_status|tags:write/u
    );

    const answers = await Promise.all(
      calls.map(async ([name, args]) => {
        const response = await callMcp(app, token, {
          tool: { name, arguments: args },
        });

        assertPrivate(response);

        return { name, text: await response.text() };
      })
    );

    // The arguments above are the only names an agent can know beforehand.
    const text = answers
      .map((answer) => answer.text.replaceAll("No such tag", ""))
      .join("\n");

    return { answers, text };
  }

  for (const [scope, seesPrivate, seesTags] of [
    ["stars:read", false, false],
    ["stars:read stars:read:private", true, false],
    ["stars:read tags:read", false, true],
    ["stars:read stars:read:private tags:read", true, true],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- One connection after another.
    const { answers, text } = await answersTo(scope);

    assert.match(text, /acme\/open/u, scope);
    assert.doesNotMatch(text, neverShared, scope);
    assert.equal(privateFacts.test(text), seesPrivate, scope);
    assert.equal(tagNames.test(text), seesTags, scope);

    // Reading tags covers the whole catalog, but not where hidden ones are used.
    const summary = answers[0].text;
    assert.equal(/Reading/u.test(summary), seesTags, scope);
    assert.equal(/Acquisition/u.test(summary), seesTags && seesPrivate, scope);
    assert.doesNotMatch(summary, /Salaries|Rumors|Regrets|Unused/u, scope);

    const catalog = answers[2].text;
    assert.equal(/Salaries.*Unused/u.test(catalog), seesTags, scope);

    // A missing permission is named, so an agent never reads it as "none".
    assert.equal(
      text.includes("needs the stars:read:private permission"),
      !seesPrivate,
      scope
    );
    assert.equal(
      text.includes("needs the tags:read permission"),
      !seesTags,
      scope
    );

    for (const answer of answers.slice(-6)) {
      assert.doesNotMatch(answer.text, /operationId/u, answer.name);
      assert.match(answer.text, /not found|unknown tool/iu, answer.name);
    }
  }

  assert.deepEqual(await owner.rpc.tags.list(), before);
  assert.deepEqual(requests, []);

  // Everything above logged nothing but that a request was counted.
  const accepted = inspect({
    event: "mcp_request",
    budget: "read",
    outcome: "accepted",
  });

  assert.deepEqual([...new Set(logs)], [accepted]);

  const token = await owner.connect("stars:read stars:read:private");
  const db = await app.getD1Database("DB");
  await db.exec("ALTER TABLE star RENAME COLUMN full_name TO moved");
  await callMcp(app, token, {
    tool: { name: "get_star", arguments: { repository: "vault/plans" } },
  });
  await eventually(() => {
    assert.deepEqual(
      [...new Set(logs)],
      [
        accepted,
        inspect({
          event: "mcp_tool_failure",
          tool: "get_star",
          error: "Error",
        }),
      ]
    );
  });
});

void test("rolling back stops agents, keeps the web app and can be reversed", async (t) => {
  const { app, bob, release } = await startMixedLibrary(t);
  const { cookie, rpc } = await signIn(app, canonical);
  const sessionId = (await sessionOf(app, cookie)) ?? "";
  const clientId = await registerClient(app, "Laptop");
  const agent = await approve(app, clientId, cookie, "stars:read tags:read");
  const other = await bob(starred(1, "acme/open"));
  const orphan = await other.connect();

  const page = async (path: string) => {
    const response = await app.dispatchFetch(canonical + path, {
      headers: { cookie },
      redirect: "manual",
    });

    return { status: response.status, html: await response.text() };
  };

  const statusOf = async (token: string) => {
    const response = await callMcp(app, token);
    await response.text();

    return response.status;
  };

  const before = await rpc.connections.list({ sessionId });
  assert.equal(await statusOf(agent.access_token), 200);
  const [library, tags] = [await rpc.stars.list({}), await rpc.tags.list()];
  const home = await page("/");
  assert.match(home.html, /data-agent-access/u);
  const agentPolicy = await page("/privacy");
  assert.match(agentPolicy.html, /href="\/settings\/connections"/u);

  await release({ mcp: false });

  // Agents find nothing, not even a request to sign in.
  assert.equal(await statusOf(agent.access_token), 404);
  const refused = await renew(app, clientId, agent.refresh_token);
  assert.equal(refused.status, 404);
  await refused.text();

  for (const path of ["/connect", "/settings/connections"]) {
    // oxlint-disable-next-line no-await-in-loop -- One page after another.
    const { status } = await page(path);
    assert.equal(status, 404, path);
  }

  // The browser session and the library go on as before.
  const site = await page("/");
  assert.equal(site.status, 200);
  assert.doesNotMatch(site.html, /data-agent-access/u);
  const policy = await page("/privacy");
  assert.equal(policy.status, 200);
  assert.doesNotMatch(policy.html, /href="\/settings\/connections"/u);
  assert.deepEqual(await rpc.stars.list({}), library);
  assert.deepEqual(await rpc.tags.list(), tags);
  const added = await rpc.tags.create({ name: "While off" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: added.id });
  const synced = await syncAfterCooldown(rpc);
  assert.equal(synced?.count, 4);
  const exported = await page("/api/library/export");
  assert.equal(exported.status, 200);
  assert.match(exported.html, /While off/u);

  // Deleting an account still removes its connections.
  const { cookie: leaving } = await signIn(
    app,
    canonical,
    githubCode(secondGithub)
  );

  const removed = await post(
    app,
    "/delete-account",
    { sessionId: await sessionOf(app, leaving) },
    leaving
  );

  assert.equal(removed.status, 200);

  await release({ mcp: true });

  // The same connection continues with the same permissions, without asking.
  assert.equal(await statusOf(agent.access_token), 200);
  assert.equal(await statusOf(orphan), 401);

  const renewed = await tokensOf(
    await renew(app, clientId, agent.refresh_token)
  );

  const filters = { tags: ["While off"] };

  const found = await callMcp(app, renewed.access_token, {
    tool: { name: "search_stars", arguments: { filters } },
  });

  assert.partialDeepStrictEqual(await resultOf(found), {
    structuredContent: { total: 1 },
  });

  const after = await rpc.connections.list({ sessionId });
  assert.deepEqual(
    after.map(({ lastUsedAt: _, ...connection }) => connection),
    before.map(({ lastUsedAt: _, ...connection }) => connection)
  );

  // Time counts while the feature is off, so a long pause ends connections.
  await release({ mcp: false });
  await passTime(app, days(91));
  await release({ mcp: true });
  assert.equal(await statusOf(renewed.access_token), 401);
  const late = await renew(app, clientId, renewed.refresh_token);
  assert.equal(late.status, 400);
  await late.text();
  assert.deepEqual(await rpc.connections.list({ sessionId }), []);
});
