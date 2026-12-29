import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "#/db/index.ts";
import { star, starTag, userTag } from "#/db/schema.ts";
import { downloadLibrary } from "#/server/library-export.ts";

import { resetDatabase } from "./fixtures/d1.ts";
import {
  expectNoCredentials,
  request as authRequest,
  secondGithub,
  signIn,
  stubSignIn,
} from "./fixtures/github-auth.ts";

async function signInWithUserId() {
  const cookie = await signIn();
  const response = await authRequest("get-session", cookie);
  const { user } = await response.json<{ user: { id: string } }>();

  return { cookie, userId: user.id };
}

async function twoUsers() {
  const alice = await signInWithUserId();
  stubSignIn(secondGithub, "bob@example.com");
  const bob = await signInWithUserId();

  return { alice, bob };
}

function repository(userId: string, githubRepoId: number) {
  const name = `project-${githubRepoId}`;

  return {
    id: `${userId}-${githubRepoId}`,
    userId,
    githubRepoId,
    name,
    fullName: `demo/${name}`,
    ownerLogin: "demo",
    htmlUrl: `https://github.com/demo/${name}`,
    description: "Café ☕\n星",
    language: "Rust",
    isPrivate: githubRepoId % 2 === 1,
    visibility:
      githubRepoId % 2 === 1 ? ("private" as const) : ("public" as const),
    isFork: false,
    isArchived: false,
    isMirror: false,
    stargazersCount: 11,
    githubCreatedAt: new Date("2023-01-01"),
    starredAt: new Date("2025-04-05T06:07:08.123Z"),
    syncedAt: new Date("2026-01-01"),
    syncId: "internal-sync",
  };
}

async function download(cookie = "", query = "") {
  const request = new Request(
    `http://localhost:3000/api/library/export${query}`,
    {
      headers: { cookie },
    }
  );

  return await downloadLibrary({ request });
}

describe("library download", () => {
  beforeEach(async () => {
    await resetDatabase();
    stubSignIn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects a download without a session", async () => {
    const response = await download();

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.text()).resolves.toBe("");
  });

  it("downloads an empty library as a private JSON attachment", async () => {
    const response = await download(await signIn());

    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "application/json",
      "content-disposition": 'attachment; filename="hoshino-library.json"',
      "cache-control": "private, no-store",
    });
    expect(response.headers.has("set-cookie")).toBeFalsy();

    await expectNoCredentials(response);

    await expect(response.json()).resolves.toStrictEqual({
      version: 1,
      repositories: [],
      tags: [],
      assignments: [],
    });
  });

  it("exports only the caller's stored metadata across pages regardless of filters", async () => {
    const { alice, bob } = await twoUsers();
    await db.batch([
      db.insert(star).values(repository(bob.userId, 999)),
      ...Array.from({ length: 26 }, (_, index) =>
        db.insert(star).values(repository(alice.userId, 5_000_000_001 + index))
      ),
    ]);

    const externalRequest = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", externalRequest);

    const response = await download(
      alice.cookie,
      `?page=2&isPrivate=false&search=missing&userId=${bob.userId}`
    );

    await expectNoCredentials(response);

    const data = await response.json<{ repositories: unknown[] }>();

    expect(data.repositories).toHaveLength(26);
    expect(data.repositories[0]).toStrictEqual({
      githubRepoId: 5_000_000_001,
      name: "project-5000000001",
      fullName: "demo/project-5000000001",
      ownerLogin: "demo",
      htmlUrl: "https://github.com/demo/project-5000000001",
      description: "Café ☕\n星",
      language: "Rust",
      isPrivate: true,
      visibility: "private",
      isFork: false,
      isTemplate: null,
      isArchived: false,
      isMirror: false,
      isSponsorable: null,
      stargazersCount: 11,
      githubCreatedAt: "2023-01-01T00:00:00.000Z",
      starredAt: "2025-04-05T06:07:08.123Z",
      syncedAt: "2026-01-01T00:00:00.000Z",
      isStarred: true,
    });
    expect(data.repositories[25]).toMatchObject({
      githubRepoId: 5_000_000_026,
      isPrivate: false,
      visibility: "public",
    });

    const repeated = await download(alice.cookie);

    await expect(repeated.json()).resolves.toStrictEqual(data);
    expect(externalRequest).not.toHaveBeenCalled();
  });

  it("preserves private tags and their assignments even after un-starring", async () => {
    const { alice, bob } = await twoUsers();
    const active = repository(alice.userId, 42);
    const inactive = { ...repository(alice.userId, 43), isStarred: false };
    const other = repository(bob.userId, 42);
    await db.insert(star).values([active, inactive, other]);
    await db.insert(userTag).values([
      {
        id: "a",
        userId: alice.userId,
        name: "Étoile ⭐",
        normalizedName: "étoile ⭐",
      },
      { id: "b", userId: alice.userId, name: "Read", normalizedName: "read" },
      {
        id: "c",
        userId: alice.userId,
        name: "Unused",
        normalizedName: "unused",
      },
      { id: "d", userId: bob.userId, name: "Secret", normalizedName: "secret" },
    ]);
    await db.insert(starTag).values([
      { userId: alice.userId, starId: active.id, tagId: "a" },
      { userId: alice.userId, starId: active.id, tagId: "b" },
      { userId: alice.userId, starId: inactive.id, tagId: "a" },
      { userId: bob.userId, starId: other.id, tagId: "d" },
    ]);

    const response = await download(alice.cookie);

    await expect(response.json()).resolves.toStrictEqual({
      version: 1,
      repositories: [
        expect.objectContaining({ githubRepoId: 42, isStarred: true }),
        expect.objectContaining({ githubRepoId: 43, isStarred: false }),
      ],
      tags: [
        { id: "a", name: "Étoile ⭐" },
        { id: "b", name: "Read" },
        { id: "c", name: "Unused" },
      ],
      assignments: [
        { githubRepoId: 42, tagId: "a" },
        { githubRepoId: 42, tagId: "b" },
        { githubRepoId: 43, tagId: "a" },
      ],
    });
  });
});
