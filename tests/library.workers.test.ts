import { createRouterClient } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { star, starTag, user, userTag } from "#/db/schema.ts";
import router from "#/server/router/index.ts";

import { resetDatabase } from "./fixtures/d1.ts";
import {
  request as authRequest,
  secondGithub,
  signIn,
  stubSignIn,
} from "./fixtures/github-auth.ts";
import { githubStarredRepo } from "./fixtures/github-stars.ts";
import { advancePastCooldown, useSyncClock } from "./fixtures/sync-cooldown.ts";
import { captureSyncDiagnostics } from "./fixtures/sync-diagnostics.ts";

// Misina captures fetch when the production GitHub client is imported.
const githubFetch = vi.hoisted(() => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);

  return fetch;
});

async function library(sessionCookie?: string) {
  const cookie = sessionCookie ?? (await signIn());

  return createRouterClient(router, {
    context: { headers: new Headers({ cookie }) },
  });
}

async function requestSync(cookie: string) {
  const headers = new Headers({ cookie, "content-type": "application/json" });

  const { response } = await new RPCHandler(router).handle(
    new Request("http://localhost/api/rpc/stars/sync", {
      method: "POST",
      headers,
      body: "{}",
    }),
    { context: { headers }, prefix: "/api/rpc" }
  );

  if (!response) {
    throw new Error("Sync route did not match");
  }

  return response;
}

const largeId = 5_000_000_001;
const bigSyncOptions = { timeout: 30_000 };

function repositories(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    starred_at: new Date(Date.UTC(2026, 0, 1) + i).toISOString(),
    repo: {
      ...githubStarredRepo.repo,
      id: largeId + i,
      node_id: `node-${i}`,
      name: `repo-${i}`,
      full_name: `fellipeutaka/repo-${i}`,
    },
  }));
}

function serve(
  repos: ReturnType<typeof repositories>,
  failure?: "rate-limit" | "sponsorship"
) {
  const pages: number[] = [];
  githubFetch.mockImplementation(async (input) => {
    const request = new Request(input);
    const url = new URL(request.url);

    if (url.pathname === "/graphql") {
      if (failure === "sponsorship") {
        return new Response(null, { status: 503 });
      }

      const { variables } = z
        .object({ variables: z.object({ ids: z.array(z.string()) }) })
        .parse(await request.json());

      const nodes = variables.ids.map((id) => ({
        id,
        hasSponsorshipsEnabled: true,
      }));

      return Response.json({ data: { nodes } });
    }

    const page = Number(url.searchParams.get("page") ?? "1");
    pages.push(page);

    if (failure === "rate-limit" && page === 6) {
      return Response.json(
        { message: "private upstream details" },
        {
          status: 429,
          headers: { "Retry-After": "Tue, 01 Jan 2030 00:05:00 GMT" },
        }
      );
    }

    const end = page * 100;
    const headers = new Headers();

    if (end < repos.length) {
      url.searchParams.set("page", String(page + 1));
      headers.set("Link", `<${url}>; rel="next"`);
    }

    return Response.json(repos.slice(end - 100, end), { headers });
  });

  return pages;
}

async function syncWithKeepTag(
  { stars, tags }: Awaited<ReturnType<typeof library>>,
  count = 1
) {
  serve(repositories(count));
  await stars.sync();
  const tag = await tags.create({ name: "Keep" });
  await tags.assign({ githubRepoId: largeId, tagId: tag.id });

  return { stars, tag };
}

async function expectEmptyLibrary({
  stars,
  tags,
}: Awaited<ReturnType<typeof library>>) {
  await expect(stars.list({})).resolves.toMatchObject({ total: 0, items: [] });
  await expect(tags.list()).resolves.toStrictEqual([]);
}

async function syncTaggedSnapshot() {
  const repos = repositories(6);
  repos[1].repo.language = "Rust";
  repos[2].repo.language = "Go";
  repos[3].repo.owner = { login: "other" };
  repos[4].repo.archived = true;
  const pages = serve(repos);
  const cookie = await signIn();
  const client = await library(cookie);
  await expectEmptyLibrary(client);

  expect(pages).toHaveLength(0);

  const { stars, tags } = client;
  await stars.sync();
  const tag = await tags.create({ name: "Interesting" });
  await Promise.all(
    repos
      .slice(0, 5)
      .map(
        async ({ repo }) =>
          await tags.assign({ githubRepoId: repo.id, tagId: tag.id })
      )
  );

  return { cookie, pages, stars, tag };
}

async function expectSignedOut(cookie: string) {
  await authRequest("sign-out", cookie, {});
  const revoked = await authRequest("get-session", cookie);

  await expect(revoked.json()).resolves.toBeNull();
}

async function separateLibraries() {
  const alice = await library();
  const repos = repositories(2);
  repos[1].repo.private = true;
  serve(repos);
  await alice.stars.sync();
  const tag = await alice.tags.create({ name: "Private" });
  await alice.tags.assign({ githubRepoId: largeId, tagId: tag.id });
  const before = await alice.stars.list({});
  stubSignIn(secondGithub, "bob@example.com");
  const bob = await library();

  return { alice, bob, tag, before };
}

describe("D1 library", () => {
  beforeEach(async () => {
    await resetDatabase();
    stubSignIn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    { failure: undefined, partial: false, outcome: "success" },
    { failure: "sponsorship", partial: true, outcome: "partial" },
  ] as const)(
    "emits only a $outcome sync diagnostic for a private library",
    async ({ failure, partial, outcome }) => {
      const { stars } = await library();
      const repos = repositories(1);
      repos[0].repo.private = true;
      serve(repos, failure);
      const diagnostics = captureSyncDiagnostics();

      await expect(stars.sync()).resolves.toStrictEqual({ count: 1, partial });
      expect(diagnostics).toStrictEqual([[{ event: "manual_sync", outcome }]]);
    }
  );

  it("stores both SQLite timestamp defaults and application Dates in microseconds", async () => {
    const updatedAt = new Date("2025-01-01T00:00:00.123Z");
    const before = Date.now();
    await db.insert(user).values({
      id: "alice",
      email: "alice@example.org",
      name: "Alice",
      updatedAt,
    });

    const row = await db.$client
      .prepare("SELECT created_at, updated_at FROM user")
      .first<{ created_at: number; updated_at: number }>();

    expect(row?.updated_at).toBe(1_735_689_600_123_000);
    expect(row?.created_at).toBeGreaterThanOrEqual(before * 1000);
    expect(row?.created_at).toBeLessThanOrEqual(Date.now() * 1000);
  });

  it("admits only one concurrent manual sync across sessions of the same user", async () => {
    const deadline = useSyncClock();
    const first = await signIn();
    const second = await signIn();
    const pages = serve([]);

    const responses = await Promise.all([
      requestSync(first),
      requestSync(second),
    ]);

    const [accepted, rejected] = responses.toSorted(
      (a, b) => a.status - b.status
    );

    expect(accepted.status).toBe(200);
    expect(rejected.status).toBe(429);
    await expect(rejected.json()).resolves.toStrictEqual({
      json: {
        status: 429,
        defined: true,
        code: "SYNC_COOLDOWN",
        message: "Manual sync cooldown active",
        data: { retryAt: deadline.toISOString() },
      },
    });
    expect(pages).toStrictEqual([1]);
  });

  it("keeps tagged starred repositories usable without contacting GitHub during a cooldown", async () => {
    useSyncClock();
    const client = await library();
    const { stars, tag } = await syncWithKeepTag(client);
    const snapshot = async () => [await stars.list({}), await stars.facets()];
    const before = await snapshot();
    serve([]);
    githubFetch.mockClear();

    await expect(stars.sync()).rejects.toMatchObject({ code: "SYNC_COOLDOWN" });
    expect(githubFetch).not.toHaveBeenCalled();
    await expect(snapshot()).resolves.toStrictEqual(before);
    await expect(
      stars.list({ search: "repo-0", tagIds: [tag.id] })
    ).resolves.toMatchObject({
      items: [{ githubRepoId: largeId, tags: [tag] }],
    });
    await expect(client.tags.create({ name: "Later" })).resolves.toMatchObject({
      name: "Later",
    });
  });

  it("lets a second user sync immediately and the first retry at the configured deadline", async () => {
    const deadline = useSyncClock();
    const { alice, bob } = await separateLibraries();
    const pages = serve([]);

    await expect(bob.stars.sync()).resolves.toStrictEqual({
      count: 0,
      partial: false,
    });

    vi.setSystemTime(deadline.getTime() - 1);

    await expect(alice.stars.sync()).rejects.toMatchObject({
      code: "SYNC_COOLDOWN",
      data: { retryAt: deadline.toISOString() },
    });

    vi.setSystemTime(deadline);

    expect(pages).toStrictEqual([1]);
    await expect(alice.stars.sync()).resolves.toStrictEqual({
      count: 0,
      partial: false,
    });
    expect(pages).toStrictEqual([1, 1]);
  });

  it("syncs six GitHub pages and paginates 501 repositories in starred order with millisecond precision", async () => {
    const { stars } = await library();
    const pages = serve(repositories(501));

    await expect(stars.sync()).resolves.toStrictEqual({
      count: 501,
      partial: false,
    });

    const first = await stars.list({});

    expect(first).toMatchObject({
      total: 501,
      pageSize: 25,
      items: { length: 25 },
    });

    const { items } = first;

    expect(items[0]).toMatchObject({
      githubRepoId: 5_000_000_501,
      starredAt: new Date("2026-01-01T00:00:00.500Z"),
    });
    expect(items[0]).not.toHaveProperty("syncId");
    expect(pages).toStrictEqual([1, 2, 3, 4, 5, 6]);
  });

  it("paginates 10,000 stars without refetching", bigSyncOptions, async () => {
    const { stars } = await library();
    const pages = serve(repositories(10_000));
    await stars.sync();

    const first = await stars.list({ sort: "stars-desc" });
    const last = await stars.list({ sort: "stars-desc", page: 400 });

    expect(first).toMatchObject({ total: 10_000, pageSize: 25 });
    expect(first.items[0].githubRepoId).toBe(largeId + 9999);
    expect(last.items.map(({ githubRepoId }) => githubRepoId)).toStrictEqual(
      Array.from({ length: 25 }, (_, index) => largeId + 24 - index)
    );
    expect(pages).toHaveLength(100);
  });

  it("fills creation dates and Unicode search fields on the next manual sync of a legacy library", async () => {
    const { stars } = await library();
    const repos = repositories(2);
    repos[0].repo.created_at = "2022-04-01T00:00:00Z";
    repos[0].repo.name = "Straße";
    repos[0].repo.description = "Re\u0301sume\u0301";
    serve(repos);
    await stars.sync();
    await db.update(star).set({
      githubCreatedAt: null,
      searchName: null,
      searchDescription: null,
    });

    await expect(stars.list({ search: "STRASSE" })).resolves.toMatchObject({
      items: [{ githubCreatedAt: null, name: "Straße" }],
    });

    advancePastCooldown();
    await stars.sync();
    const { items } = await stars.list({ sort: "created-asc" });

    expect(items[0]).toMatchObject({
      githubCreatedAt: new Date(repos[0].repo.created_at),
      starredAt: new Date(repos[0].starred_at),
    });
    await expect(stars.list({ search: "RÉSUMÉ" })).resolves.toMatchObject({
      items: [{ name: "Straße" }],
    });
    await expect(
      db.query.star.findFirst({ where: eq(star.githubRepoId, largeId) })
    ).resolves.toMatchObject({
      searchName: "strasse",
      searchDescription: "résumé",
    });
    await expect(stars.facets()).resolves.toMatchObject({
      lastSyncedAt: items[0].syncedAt,
    });
  });

  it("keeps IDs and tags on transfer and re-star", bigSyncOptions, async () => {
    const { stars, tags } = await library();
    const repos = repositories(2001);
    serve(repos);

    await expect(stars.sync()).resolves.toStrictEqual({
      count: 2001,
      partial: false,
    });

    const [original] = await db
      .select()
      .from(star)
      .where(eq(star.githubRepoId, largeId));

    const tag = await tags.create({ name: "Read later" });
    await tags.assign({ githubRepoId: largeId, tagId: tag.id });
    advancePastCooldown();
    await stars.sync();

    await expect(stars.list({})).resolves.toMatchObject({ total: 2001 });

    serve(repos.slice(1));
    advancePastCooldown();
    await stars.sync();

    await expect(stars.list({})).resolves.toMatchObject({ total: 2000 });

    const renamed = repositories(1);
    Object.assign(renamed[0].repo, {
      name: "new",
      full_name: "other/new",
      owner: { login: "other" },
    });
    serve(renamed);
    advancePastCooldown();
    await stars.sync();

    await expect(stars.list({})).resolves.toMatchObject({
      items: [{ id: original.id, fullName: "other/new", tags: [tag] }],
    });
  });

  it("marks imported stars inactive on a complete empty sync and keeps their assignments", async () => {
    const client = await library();
    const { stars, tag } = await syncWithKeepTag(client);
    await db.update(star).set({ syncId: null });

    const {
      items: [original],
    } = await stars.list({});

    serve([]);

    advancePastCooldown();

    await expect(stars.sync()).resolves.toStrictEqual({
      count: 0,
      partial: false,
    });
    await expect(stars.list({})).resolves.toMatchObject({ items: [] });
    await expect(db.query.starTag.findMany()).resolves.toMatchObject([
      { starId: original.id, tagId: tag.id },
    ]);
  });

  it("matches mixed-case Unicode and long literal phrases across repository names and descriptions", async () => {
    const { stars } = await library();
    const repos = repositories(3);
    const phrase = "Préférence_100% ".repeat(12).trim();
    repos[0].repo.name = "ÉTOILE";
    repos[1].repo.description = `Explore ${phrase} here`;
    repos[2].repo.description = "préférenceX1000";
    serve(repos);
    await stars.sync();

    await expect(stars.list({ search: " ÉtoIlE " })).resolves.toMatchObject({
      items: [{ githubRepoId: largeId }],
    });
    await expect(
      stars.list({ search: phrase.toUpperCase() })
    ).resolves.toMatchObject({ items: [{ name: "repo-1" }] });
    await expect(
      stars.list({ search: "Préférence_100%" })
    ).resolves.toMatchObject({ items: [{ name: "repo-1" }] });
  });

  it("matches a Greek sigma at the end of a search within a longer word", async () => {
    const { stars } = await library();
    const repos = repositories(2);
    repos[0].repo.name = "ΚΟΣΜΟΣ";
    repos[1].repo.description = "Explore κοσμος";
    serve(repos);
    await stars.sync();

    await expect(stars.list({ search: "ΚΟΣ" })).resolves.toMatchObject({
      items: [{ name: "repo-1" }, { name: "ΚΟΣΜΟΣ" }],
    });
  });

  it("combines owner, language, attribute and tag filters even with large selections", async () => {
    const { stars, tag } = await syncTaggedSnapshot();
    const extra = Array.from({ length: 105 }, (_, i) => String(i));

    const selection = {
      languages: ["TypeScript", "Rust", ...extra],
      ownerLogin: "fellipeutaka",
      isSource: true,
      isArchived: false,
      isSponsorable: true,
      tagIds: [tag.id, ...extra],
      search: "REPO",
    };

    await expect(stars.list(selection)).resolves.toMatchObject({
      items: [
        { name: "repo-1", tags: [tag] },
        { name: "repo-0", tags: [tag] },
      ],
    });

    const withUntagged = await stars.list({
      ...selection,
      includeUntagged: true,
    });

    expect(withUntagged.items.map(({ name }) => name)).toStrictEqual([
      "repo-5",
      "repo-1",
      "repo-0",
    ]);
  });

  it("returns a conflict for duplicate normalized tag names on create or rename", async () => {
    const { tags } = await library();
    const first = await tags.create({ name: "Étoile" });
    const other = await tags.create({ name: "Reading" });

    await expect(tags.create({ name: " étoile " })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(
      tags.rename({ tagId: other.id, name: "ÉTOILE" })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(tags.list()).resolves.toStrictEqual([other, first]);
  });

  it("rolls back earlier writes when a late statement in a snapshot fails", async () => {
    const client = await library();
    const { stars } = await syncWithKeepTag(client);
    const before = await stars.list({});
    const facets = await stars.facets();
    await db.$client
      .prepare(`
        CREATE TRIGGER reject_star BEFORE INSERT ON star
        WHEN NEW.github_repo_id = 5000000501
        BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END
      `)
      .run();
    const replacement = repositories(501);
    replacement[0].repo.name = "must roll back";
    serve(replacement);

    advancePastCooldown();

    await expect(stars.sync()).rejects.toThrow("synthetic write failure");
    await expect(stars.list({})).resolves.toStrictEqual(before);
    await expect(stars.facets()).resolves.toStrictEqual(facets);
    await expect(db.select().from(star)).resolves.toHaveLength(1);
  });

  it("retains the tagged snapshot and returns HTTP 429 with retry timing on a sixth-page rate limit", async () => {
    useSyncClock();
    const cookie = await signIn();
    const headers = new Headers({ cookie, "content-type": "application/json" });
    const client = createRouterClient(router, { context: { headers } });
    const { stars } = await syncWithKeepTag(client);
    const before = await stars.list({});
    const facets = await stars.facets();
    const pages = serve(repositories(501), "rate-limit");

    advancePastCooldown();
    const response = await requestSync(cookie);

    expect(pages).toStrictEqual([1, 2, 3, 4, 5, 6]);
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toStrictEqual({
      json: {
        status: 429,
        defined: true,
        code: "GITHUB_RATE_LIMITED",
        message: "GitHub API rate limit exceeded",
        data: { retryAt: "2030-01-01T00:05:00.000Z" },
      },
    });
    await expect(stars.list({})).resolves.toStrictEqual(before);
    await expect(stars.facets()).resolves.toStrictEqual(facets);
  });

  it("preserves missing stars and tags during partial enrichment and excludes unknowns from both active filters", async () => {
    const client = await library();
    const { stars, tag } = await syncWithKeepTag(client, 2);
    const partial = repositories(1);
    partial[0].repo.name = "updated";
    serve(partial, "sponsorship");

    advancePastCooldown();

    await expect(stars.sync()).resolves.toStrictEqual({
      count: 1,
      partial: true,
    });
    await expect(stars.list({})).resolves.toMatchObject({
      items: [
        { name: "repo-1", isSponsorable: true },
        { name: "updated", tags: [tag], isSponsorable: null },
      ],
    });
    await expect(stars.list({ isSponsorable: false })).resolves.toMatchObject({
      items: [],
    });
    await expect(stars.list({ isSponsorable: true })).resolves.toMatchObject({
      items: [{ name: "repo-1" }],
    });
  });

  it("restores the tagged sync snapshot only for the returning account without another sync", async () => {
    const { cookie, pages, stars, tag } = await syncTaggedSnapshot();
    const snapshot = await stars.list({});

    expect(snapshot).toMatchObject({
      total: 6,
      items: { length: 6, 0: { name: "repo-5", tags: [] } },
    });

    const selection = {
      ownerLogin: "fellipeutaka",
      languages: ["Rust", "TypeScript"],
      isArchived: false,
      tagIds: [tag.id],
    };

    const matches = await stars.list(selection);

    expect(matches).toMatchObject({
      total: 2,
      items: [
        { name: "repo-1", language: "Rust", tags: [tag] },
        { name: "repo-0", language: "TypeScript", tags: [tag] },
      ],
    });

    await expectSignedOut(cookie);
    stubSignIn(secondGithub, "bob@example.com");
    await expectEmptyLibrary(await library());

    stubSignIn();
    const returning = await library();

    await expect(returning.stars.list({})).resolves.toStrictEqual(snapshot);
    await expect(returning.stars.list(selection)).resolves.toStrictEqual(
      matches
    );
    expect(pages).toStrictEqual([1]);
  });

  it("isolates private stars and tags during another user's reconciliation", async () => {
    const { alice, bob, before } = await separateLibraries();

    await expect(bob.stars.list({})).resolves.toMatchObject({ items: [] });
    await expect(bob.tags.list()).resolves.toStrictEqual([]);

    serve(repositories(1));
    await bob.stars.sync();

    await expect(bob.stars.list({})).resolves.toMatchObject({
      items: [{ tags: [] }],
    });

    serve([]);
    advancePastCooldown();
    await bob.stars.sync();

    await expect(alice.stars.list({})).resolves.toStrictEqual(before);
  });

  it("rejects assigning another user's tags or stars and deleting their tags", async () => {
    const { bob, tag } = await separateLibraries();
    serve(repositories(1));
    await bob.stars.sync();
    const other = await bob.tags.create({ name: "Private" });

    await expect(
      bob.tags.assign({ githubRepoId: largeId, tagId: tag.id })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      bob.tags.assign({ githubRepoId: largeId + 1, tagId: other.id })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(bob.tags.delete({ tagId: tag.id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("enforces assignment ownership and cascades deletion in D1", async () => {
    const { alice, bob, before, tag } = await separateLibraries();
    const other = await bob.tags.create({ name: "Private" });

    const [ownedTag] = await db
      .select()
      .from(userTag)
      .where(eq(userTag.id, other.id));

    await expect(
      db
        .insert(starTag)
        .values({
          userId: ownedTag.userId,
          starId: before.items[0].id,
          tagId: other.id,
        })
        .run()
    ).rejects.toHaveProperty(
      "cause.message",
      expect.stringContaining("FOREIGN KEY constraint failed")
    );

    await alice.tags.delete({ tagId: tag.id });

    await expect(db.select().from(starTag)).resolves.toStrictEqual([]);
  });
});
