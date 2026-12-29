import { exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { db } from "#/db/index.ts";
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  star,
  starTag,
  syncOutcome,
  user,
  userTag,
} from "#/db/schema.ts";
import { mcpResponse } from "#/server/mcp/endpoint.ts";
import {
  accessTokenPrefix,
  hashToken,
  mcpResource,
} from "#/server/mcp/tokens.ts";

import { resetDatabase } from "./fixtures/d1.ts";

type Arguments = Record<string, z.infer<ReturnType<typeof z.json>>>;

// Match the reference library used for each pass in the read budget.
const size = 5000;
const userId = "owner";
const now = Date.now();
const token = "synthetic";
const tagNames = ["Backend", "CLI", "Data", "Editor", "Frontend"];

/** Give every other repository one tag, or every repository three. */
async function createLibrary(dense = false) {
  await resetDatabase();
  await db
    .insert(user)
    .values({ id: userId, name: "O", email: "o@example.com" });
  await db.insert(syncOutcome).values({
    userId,
    lastSyncStatus: "complete",
    lastSyncedAt: new Date(now),
  });
  await db.insert(userTag).values(
    tagNames.map((name) => ({
      id: name,
      userId,
      name,
      normalizedName: name.toLowerCase(),
    }))
  );

  const stars = Array.from({ length: size }, (_, index) =>
    db.insert(star).values({
      id: String(index),
      userId,
      githubRepoId: index + 1,
      name: `repo-${index}`,
      fullName: `owner-${index % 50}/repo-${index}`,
      ownerLogin: `owner-${index % 50}`,
      description: "A synthetic repository",
      searchName: `repo-${index}`,
      searchDescription: "a synthetic repository",
      htmlUrl: "https://github.com/owner/repo",
      language: index % 4 ? "TypeScript" : "Rust",
      isPrivate: false,
      visibility: "public",
      isFork: false,
      isArchived: false,
      stargazersCount: index % 100,
      githubCreatedAt: index % 10 ? new Date(now - index * 5000) : null,
      starredAt: new Date(now - index * 1000),
    })
  );

  const links = stars.flatMap((_, index) => {
    if (!dense && index % 2 !== 0) {
      return [];
    }

    const tags = dense
      ? tagNames.slice(0, 3)
      : [tagNames[(index / 2) % tagNames.length]];

    return tags.map((tagId) =>
      db.insert(starTag).values({ userId, starId: String(index), tagId })
    );
  });

  const statements = [...stars, ...links];

  for (let i = 0; i < statements.length; i += 1000) {
    const [first, ...rest] = statements.slice(i, i + 1000);
    // oxlint-disable-next-line no-await-in-loop -- Insert repositories before their tags.
    await db.batch([first, ...rest]);
  }
}

async function connect() {
  const scopes = JSON.stringify(["stars:read", "tags:read"]);
  const date = new Date(now);
  const owner = { clientId: "client", userId };
  await db
    .insert(oauthClient)
    .values({ id: "client", clientId: "client", redirectUris: "[]" });
  await db.insert(oauthConsent).values({
    ...owner,
    id: "connection",
    scopes,
    createdAt: date,
    updatedAt: date,
    lastUsedAt: date,
  });
  await db.insert(oauthAccessToken).values({
    ...owner,
    id: "token",
    referenceId: "connection",
    token: await hashToken(token),
    scopes,
    resources: JSON.stringify([mcpResource.href]),
    createdAt: date,
    expiresAt: new Date(now + 600_000),
  });
}

/** Rows charged to the user so far, as AuthStorage keeps them. */
async function charged() {
  const stored = await exports.AuthStorage.getByName(
    `agent-usage:${userId}`
  ).get("usage");

  return z
    .record(z.string(), z.object({ used: z.number() }))
    .parse(JSON.parse(stored ?? "{}"))["read:user:rows:86400"]?.used;
}

const resultSchema = z.object({
  result: z.object({
    isError: z.literal(false).optional(),
    structuredContent: z.looseObject({ nextCursor: z.string().nullish() }),
  }),
});

/** Call a tool and compare what it was charged with what D1 bills for it. */
async function measure(name: string, args: Arguments) {
  const client = db.$client;
  const prepare = client.prepare.bind(client);
  const queries: { sql: string; params: unknown[] }[] = [];

  const spy = vi.spyOn(client, "prepare").mockImplementation((sql) => {
    const statement = prepare(sql);
    const bind = statement.bind.bind(statement);

    vi.spyOn(statement, "bind").mockImplementation((...params) => {
      queries.push({ sql, params });

      return bind(...params);
    });

    return statement;
  });

  // Measure pages independently, even when a traversal exceeds a daily budget.
  await exports.AuthStorage.getByName(`agent-usage:${userId}`).delete("usage");

  const response = await mcpResponse(
    new Request(mcpResource, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${accessTokenPrefix}${token}`,
        "content-type": "application/json",
        "mcp-protocol-version": "2025-06-18",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    })
  );

  const text = await response.text();
  spy.mockRestore();
  const data = /^data: (?<json>.+)$/mu.exec(text)?.groups?.json ?? text;
  const { result } = resultSchema.parse(JSON.parse(data));

  // Reading again costs the same and also works for queries without metadata.
  const bills = await Promise.all(
    queries.map(async ({ sql, params }) => {
      const { meta } = await prepare(sql)
        .bind(...params)
        .all();

      return meta.rows_read;
    })
  );

  return {
    charge: (await charged()) ?? 0,
    read: bills.reduce((sum, rows) => sum + rows, 0),
    cursor: result.structuredContent.nextCursor,
  };
}

const page = { limit: 100 };
const rare = { ...page, filters: { search: "repo-4999" } };

describe("rows charged for reading a library", () => {
  beforeAll(async () => {
    await createLibrary();
    await connect();
  });

  it.each([
    ["get_star", { repository: 500 }],
    ["get_star", { repository: "owner-1/repo-1" }],
    ["list_tags", {}],
    ["list_filters", {}],
    ["get_library_summary", {}],
    ["search_stars", page],
    ["search_stars", rare],
    ["search_stars", { ...page, filters: { languages: ["Rust"] } }],
    ["search_stars", { ...page, filters: { isArchived: true } }],
    ["search_stars", { ...page, filters: { tags: ["CLI"] } }],
    ["search_stars", { ...page, filters: { untagged: true } }],
    ["search_stars", { ...page, filters: { tags: ["CLI"], untagged: true } }],
  ])("cover %s with %j", async (name, args) => {
    const { charge, read } = await measure(name, args);

    expect(read).toBeGreaterThan(0);
    expect(charge).toBeGreaterThanOrEqual(read);
  });

  it.each<Arguments>([
    { sort: "starred" },
    { sort: "stars-desc" },
    { sort: "created-desc" },
    { filters: { search: "repo" } },
    { filters: { tags: ["CLI"] }, limit: 50 },
    { filters: { untagged: true } },
  ])("cover every page of %j", async (query) => {
    let cursor: string | null | undefined;

    do {
      // oxlint-disable-next-line no-await-in-loop -- Each page follows the last.
      const next = await measure("search_stars", {
        ...page,
        ...query,
        ...(cursor && { cursor }),
      });

      expect(next.charge).toBeGreaterThanOrEqual(next.read);

      ({ cursor } = next);
    } while (cursor);
  });

  it("read nothing extra to look for text stored before syncs folded it", async () => {
    const { read } = await measure("search_stars", rare);

    expect(read).toBeLessThan(size * 2.1);
  });
});

describe("rows charged when every repository has three tags", () => {
  beforeAll(async () => {
    await createLibrary(true);
    await connect();
  });

  it.each([
    ["get_library_summary", {}],
    ["search_stars", page],
    ["search_stars", { ...page, filters: { tags: ["CLI"] } }],
    ["search_stars", { ...page, filters: { untagged: true } }],
  ])("cover %s with %j", async (name, args) => {
    const { charge, read } = await measure(name, args);

    expect(charge).toBeGreaterThanOrEqual(read);
  });
});
