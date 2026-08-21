import { and, eq, sql } from "drizzle-orm";
import { createMisina } from "misina";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { account, star } from "#/db/schema.ts";

import { createManualStarSync } from "./manual-sync.ts";
import type {
  GithubAccountSource,
  GithubStarredRepoSource,
  StarRepository,
  StarredRepo,
} from "./manual-sync.ts";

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

const githubErrorSchema = z.object({
  message: z.string(),
});

export interface GithubApiResponse {
  data: GithubApiPayload;
  status: number;
  statusText: string;
  headers: Record<string, string>;
}

export type GithubApiPayload =
  | null
  | boolean
  | number
  | string
  | GithubApiPayload[]
  | { [key: string]: GithubApiPayload };

export interface GithubApiClient {
  get: (
    url: string,
    options: { headers: Record<string, string> }
  ) => Promise<GithubApiResponse>;
}

const githubApi = createMisina({
  retry: false,
  throwHttpErrors: false,
  timeout: false,
});

const productionGithubApiClient: GithubApiClient = {
  get: async (url, options) =>
    await githubApi.get<GithubApiPayload>(url, options),
};

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) {
    return null;
  }
  for (const part of linkHeader.split(",")) {
    const match = /<(?<url>[^>]+)>;\s*rel="(?<rel>[^"]+)"/u.exec(part);
    if (match?.groups?.rel === "next") {
      return match.groups.url ?? null;
    }
  }
  return null;
}

function getHeader(
  headers: Record<string, string>,
  name: string
): string | null {
  const header = Object.entries(headers).find(
    ([headerName]) => headerName.toLowerCase() === name.toLowerCase()
  );
  return header?.[1] ?? null;
}

function hasRateLimitMessage(data: GithubApiPayload): boolean {
  const result = githubErrorSchema.safeParse(data);

  if (!result.success) {
    return false;
  }

  const { message } = result.data;
  return /rate limit/iu.test(message);
}

function isRateLimitResponse(response: GithubApiResponse): boolean {
  if (response.status === 429) {
    return true;
  }

  if (response.status !== 403) {
    return false;
  }

  return (
    getHeader(response.headers, "x-ratelimit-remaining") === "0" ||
    hasRateLimitMessage(response.data)
  );
}

function parseGithubStarredRepoPage(
  data: GithubApiPayload
): z.infer<typeof githubStarredRepoSchema>[] {
  const result = z.array(githubStarredRepoSchema).safeParse(data);

  if (!result.success) {
    throw new Error("GitHub API returned malformed starred repository page", {
      cause: result.error,
    });
  }

  return result.data;
}

async function fetchAllStarredRepos(
  githubApiClient: GithubApiClient,
  accessToken: string
) {
  const repos: z.infer<typeof githubStarredRepoSchema>[] = [];
  let url: string | null = "https://api.github.com/user/starred?per_page=100";

  while (url) {
    // oxlint-disable-next-line no-await-in-loop
    const response = await githubApiClient.get(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github.star+json",
        "User-Agent": "hoshino",
      },
    });

    if (isRateLimitResponse(response)) {
      throw new Error("GitHub API rate limit exceeded");
    }

    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        `GitHub API request failed: ${response.status} ${response.statusText}`
      );
    }

    const page = parseGithubStarredRepoPage(response.data);
    repos.push(...page);

    url = parseNextLink(getHeader(response.headers, "link"));
  }

  return repos;
}

function translateGithubStarredRepo(
  starredRepo: z.infer<typeof githubStarredRepoSchema>
): StarredRepo {
  const { starred_at: starredAt, repo } = starredRepo;

  return {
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
    starredAt: new Date(starredAt),
  };
}

const githubAccountSource: GithubAccountSource = {
  getAccessToken: async (userId) => {
    const githubAccount = await db.query.account.findFirst({
      where: and(eq(account.userId, userId), eq(account.providerId, "github")),
    });

    return githubAccount?.accessToken ?? null;
  },
};

export function createGithubStarredRepoSource(
  githubApiClient: GithubApiClient = productionGithubApiClient
): GithubStarredRepoSource {
  return {
    list: async (accessToken) => {
      const repos = await fetchAllStarredRepos(githubApiClient, accessToken);
      return repos.map(translateGithubStarredRepo);
    },
  };
}

const starRepository: StarRepository = {
  upsert: async (userId, repos) => {
    if (repos.length === 0) {
      return;
    }

    await db
      .insert(star)
      .values(
        repos.map(
          ({
            githubRepoId,
            name,
            fullName,
            ownerLogin,
            description,
            htmlUrl,
            language,
            isPrivate,
            isFork,
            isTemplate,
            isArchived,
            stargazersCount,
            starredAt,
          }) => ({
            id: crypto.randomUUID(),
            userId,
            githubRepoId,
            name,
            fullName,
            ownerLogin,
            description,
            htmlUrl,
            language,
            isPrivate,
            isFork,
            isTemplate,
            isArchived,
            stargazersCount,
            starredAt,
          })
        )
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
  },
};

export const manualStarSync = createManualStarSync({
  account: githubAccountSource,
  github: createGithubStarredRepoSource(),
  stars: starRepository,
});
