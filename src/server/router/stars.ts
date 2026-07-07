import { and, eq, ilike, or, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { account, star } from "#/db/schema.ts";
import { authorized } from "#/server/middleware/auth.ts";

const githubStarredRepoSchema = z.object({
  starred_at: z.string(),
  repo: z.object({
    id: z.number(),
    name: z.string(),
    full_name: z.string(),
    owner: z.object({ login: z.string() }),
    description: z.string().nullable(),
    html_url: z.string(),
    language: z.string().nullable(),
    private: z.boolean(),
    fork: z.boolean(),
    is_template: z.boolean().nullish(),
    archived: z.boolean(),
    stargazers_count: z.number(),
  }),
});

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) {
    return null;
  }
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<(?<url>[^>]+)>;\s*rel="(?<rel>[^"]+)"/u);
    if (match?.groups?.rel === "next") {
      return match.groups.url ?? null;
    }
  }
  return null;
}

async function fetchAllStarredRepos(accessToken: string) {
  const repos: z.infer<typeof githubStarredRepoSchema>[] = [];
  let url: string | null = "https://api.github.com/user/starred?per_page=100";

  while (url) {
    // biome-ignore lint/nursery/noAwaitInLoop: pagination — next URL is only known after the previous response
    // oxlint-disable-next-line no-await-in-loop
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github.star+json",
        "User-Agent": "hoshino",
      },
    });

    if (!response.ok) {
      throw new Error(
        `GitHub API request failed: ${response.status} ${response.statusText}`
      );
    }

    // oxlint-disable-next-line no-await-in-loop
    const body = await response.json();
    const page = z.array(githubStarredRepoSchema).parse(body);
    repos.push(...page);

    url = parseNextLink(response.headers.get("link"));
  }

  return repos;
}

export const sync = authorized.handler(async ({ context }) => {
  const githubAccount = await db.query.account.findFirst({
    where: and(
      eq(account.userId, context.user.id),
      eq(account.providerId, "github")
    ),
  });

  if (!githubAccount?.accessToken) {
    throw new Error("No GitHub account connected");
  }

  const repos = await fetchAllStarredRepos(githubAccount.accessToken);

  if (repos.length > 0) {
    await db
      .insert(star)
      .values(
        repos.map(({ starred_at, repo }) => ({
          id: crypto.randomUUID(),
          userId: context.user.id,
          githubRepoId: repo.id,
          name: repo.name,
          fullName: repo.full_name,
          ownerLogin: repo.owner.login,
          description: repo.description,
          htmlUrl: repo.html_url,
          language: repo.language,
          isPrivate: repo.private,
          isFork: repo.fork,
          isTemplate: repo.is_template ?? false,
          isArchived: repo.archived,
          stargazersCount: repo.stargazers_count,
          starredAt: new Date(starred_at),
        }))
      )
      .onConflictDoUpdate({
        target: [star.userId, star.githubRepoId],
        set: {
          name: sql`excluded.name`,
          fullName: sql`excluded.full_name`,
          ownerLogin: sql`excluded.owner_login`,
          description: sql`excluded.description`,
          htmlUrl: sql`excluded.html_url`,
          language: sql`excluded.language`,
          isPrivate: sql`excluded.is_private`,
          isFork: sql`excluded.is_fork`,
          isTemplate: sql`excluded.is_template`,
          isArchived: sql`excluded.is_archived`,
          stargazersCount: sql`excluded.stargazers_count`,
          starredAt: sql`excluded.starred_at`,
          syncedAt: new Date(),
        },
      });
  }

  return { count: repos.length };
});

// FR-003: full-text search — repos by name/description, scoped to the caller's stars.
// FR-004: owner/org filter — filter by ownerLogin.
export const list = authorized
  .input(
    z.object({
      search: z.string().trim().optional(),
      ownerLogin: z.string().trim().optional(),
    })
  )
  .handler(async ({ context, input }) => {
    const searchTerm = input.search ? `%${input.search}%` : null;

    return await db.query.star.findMany({
      where: and(
        eq(star.userId, context.user.id),
        searchTerm
          ? or(
              ilike(star.name, searchTerm),
              ilike(star.description, searchTerm)
            )
          : undefined,
        input.ownerLogin ? eq(star.ownerLogin, input.ownerLogin) : undefined
      ),
      orderBy: (fields, { desc }) => desc(fields.starredAt),
    });
  });

export default {
  sync,
  list,
};
