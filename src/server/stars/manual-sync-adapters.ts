import type { Account, DBAdapter } from "better-auth";
import { and, eq, getTableColumns, isNull, ne, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { createMisina } from "misina";
import { caseFold } from "unicode-case-folding";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { star } from "#/db/schema.ts";
import { auth } from "#/server/auth.ts";

import { GithubRateLimitError } from "./github-rate-limit-error.ts";
import {
  createManualStarSync,
  GithubReconnectRequiredError,
} from "./manual-sync.ts";
import type {
  GithubAccountSource,
  GithubStarredRepoList,
  GithubStarredRepoSource,
  StarRepository,
  StarredRepo,
} from "./manual-sync.ts";
import {
  classifyRepositoryVisibility,
  reportedVisibilitySchema,
} from "./repository-visibility.ts";
import { recordSyncOutcome } from "./sync-outcome.ts";

const githubStarredRepoSchema = z.object({
  starred_at: z.string(),
  repo: z.object({
    id: z.number(),
    node_id: z.string(),
    name: z.string(),
    full_name: z.string(),
    owner: z.object({ login: z.string() }),
    description: z.string().nullable(),
    html_url: z.string(),
    language: z.string().nullable(),
    private: z.boolean(),
    visibility: reportedVisibilitySchema,
    fork: z.boolean(),
    is_template: z.boolean().nullish(),
    archived: z.boolean(),
    mirror_url: z.string().nullish(),
    stargazers_count: z.number(),
    created_at: z.iso.datetime().nullish(),
  }),
});

const githubGraphqlResponseSchema = z.object({
  data: z
    .object({
      nodes: z.array(
        z
          .object({
            id: z.string(),
            hasSponsorshipsEnabled: z.boolean(),
          })
          .nullable()
      ),
    })
    .nullable()
    .optional(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

const rateLimitMessage = z.object({
  message: z.string().regex(/rate[ -]limit|abuse detection mechanism/iu),
});

const rateLimitDocumentation = z.object({
  documentation_url: z.string().regex(/rate-limits/iu),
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
  post?: (
    url: string,
    body: GithubApiPayload,
    options: { headers: Record<string, string> }
  ) => Promise<GithubApiResponse>;
}

export type StarRecord = StarredRepo & {
  id: string;
  isStarred: boolean;
  userId: string;
};

export interface StarRecordStore {
  reconcile: (
    userId: string,
    records: readonly StarRecord[],
    complete: boolean
  ) => Promise<void>;
}

const githubApi = createMisina({
  parseJson: (text, context) => {
    try {
      const data: unknown = JSON.parse(text);

      return data;
    } catch (error) {
      // Keep the status and headers available even if GitHub truncated an error body.
      if (context?.response.ok === false) {
        return null;
      }

      throw error;
    }
  },
  retry: false,
  throwHttpErrors: false,
  timeout: false,
});

const productionGithubApiClient: GithubApiClient = {
  get: async (url, options) =>
    await githubApi.get<GithubApiPayload>(url, options),
  post: async (url, body, options) =>
    await githubApi.post<GithubApiPayload>(url, body, options),
};

const sponsorshipQuery = `
  query RepositorySponsorshipEligibility($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Repository {
        id
        hasSponsorshipsEnabled
      }
    }
  }
`;

const sponsorshipBatchSize = 100;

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

function hasRateLimitDetails(data: GithubApiPayload): boolean {
  return (
    rateLimitMessage.safeParse(data).success ||
    rateLimitDocumentation.safeParse(data).success
  );
}

function futureTime(timestamp: number, now: number): string | undefined {
  const date = new Date(timestamp);

  return timestamp > now && date.getUTCFullYear() <= 9999
    ? date.toISOString()
    : undefined;
}

function parseRetryAfter(value: string, now: number): string | undefined {
  if (/^\d+$/u.test(value)) {
    return futureTime(now + Number(value) * 1000, now);
  }

  // Date parsing also accepts non-HTTP formats, including signed and fractional numbers.
  const date = new Date(value);

  return date.toUTCString() === value
    ? futureTime(date.getTime(), now)
    : undefined;
}

function getRateLimitError(
  response: GithubApiResponse
): GithubRateLimitError | null {
  if (response.status !== 429 && response.status !== 403) {
    return null;
  }

  const exhausted =
    getHeader(response.headers, "x-ratelimit-remaining")?.trim() === "0";

  const retryAfter = getHeader(response.headers, "retry-after")?.trim();
  const now = Date.now();
  const retryAt = retryAfter && parseRetryAfter(retryAfter, now);

  if (retryAt) {
    return new GithubRateLimitError(retryAt);
  }

  if (
    response.status === 403 &&
    !exhausted &&
    !hasRateLimitDetails(response.data)
  ) {
    return null;
  }

  const reset = getHeader(response.headers, "x-ratelimit-reset")?.trim();

  if (exhausted && reset && /^\d+$/u.test(reset)) {
    return new GithubRateLimitError(futureTime(Number(reset) * 1000, now));
  }

  return new GithubRateLimitError();
}

function parseGithubStarredRepoPage(
  data: GithubApiPayload
): z.infer<typeof githubStarredRepoSchema>[] {
  const result = z.array(githubStarredRepoSchema).safeParse(data);

  if (!result.success) {
    throw new Error("GitHub API returned malformed starred repository page");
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
    let response: GithubApiResponse | undefined;

    try {
      // oxlint-disable-next-line no-await-in-loop
      response = await githubApiClient.get(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/vnd.github.star+json",
          "User-Agent": "hoshino",
        },
      });
    } catch {
      // Discard the transport error because it can include request headers.
      response = undefined;
    }

    if (!response) {
      throw new Error("GitHub connection lost");
    }

    const rateLimit = getRateLimitError(response);

    if (rateLimit) {
      throw rateLimit;
    }

    if (response.status < 200 || response.status >= 300) {
      throw new Error(`GitHub API request failed: ${response.status}`);
    }

    const page = parseGithubStarredRepoPage(response.data);
    repos.push(...page);

    url = parseNextLink(getHeader(response.headers, "link"));
  }

  return repos;
}

function translateGithubStarredRepo(
  starredRepo: z.infer<typeof githubStarredRepoSchema>,
  sponsorshipEligibility: Map<string, boolean>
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
    visibility: classifyRepositoryVisibility(repo),
    isFork: repo.fork,
    isTemplate: repo.is_template ?? null,
    isArchived: repo.archived,
    isMirror: repo.mirror_url === undefined ? null : repo.mirror_url !== null,
    isSponsorable: sponsorshipEligibility.get(repo.node_id) ?? null,
    stargazersCount: repo.stargazers_count,
    githubCreatedAt: repo.created_at ? new Date(repo.created_at) : null,
    starredAt: new Date(starredAt),
  };
}

function hasUnknownRestAttributes(
  starredRepo: z.infer<typeof githubStarredRepoSchema>
): boolean {
  const { repo } = starredRepo;

  return (
    repo.is_template === null ||
    repo.is_template === undefined ||
    repo.mirror_url === undefined
  );
}

async function fetchSponsorshipBatch(
  githubApiClient: GithubApiClient,
  accessToken: string,
  nodeIds: readonly string[]
): Promise<{ eligibility: Map<string, boolean>; partial: boolean }> {
  const eligibility = new Map<string, boolean>();

  try {
    if (!githubApiClient.post) {
      return { eligibility, partial: true };
    }

    const response = await githubApiClient.post(
      "https://api.github.com/graphql",
      {
        query: sponsorshipQuery,
        variables: { ids: [...nodeIds] },
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "hoshino",
        },
      }
    );

    if (response.status < 200 || response.status >= 300) {
      return { eligibility, partial: true };
    }

    const parsed = githubGraphqlResponseSchema.safeParse(response.data);

    if (!parsed.success || !parsed.data.data) {
      return { eligibility, partial: true };
    }

    for (const node of parsed.data.data.nodes) {
      if (node) {
        eligibility.set(node.id, node.hasSponsorshipsEnabled);
      }
    }

    const hasMissingNodes = nodeIds.some((nodeId) => !eligibility.has(nodeId));

    return {
      eligibility,
      partial: hasMissingNodes || Boolean(parsed.data.errors?.length),
    };
  } catch {
    return { eligibility, partial: true };
  }
}

async function fetchSponsorshipEligibility(
  githubApiClient: GithubApiClient,
  accessToken: string,
  starredRepos: readonly z.infer<typeof githubStarredRepoSchema>[]
): Promise<{ eligibility: Map<string, boolean>; partial: boolean }> {
  const eligibility = new Map<string, boolean>();
  let partial = false;

  if (starredRepos.length === 0) {
    return { eligibility, partial };
  }

  if (!githubApiClient.post) {
    return { eligibility, partial: true };
  }

  const nodeIdBatches: string[][] = [];

  for (
    let offset = 0;
    offset < starredRepos.length;
    offset += sponsorshipBatchSize
  ) {
    nodeIdBatches.push(
      starredRepos
        .slice(offset, offset + sponsorshipBatchSize)
        .map(({ repo }) => repo.node_id)
    );
  }

  const batches = await Promise.all(
    nodeIdBatches.map(
      async (nodeIds) =>
        await fetchSponsorshipBatch(githubApiClient, accessToken, nodeIds)
    )
  );

  for (const batch of batches) {
    for (const [nodeId, isSponsorable] of batch.eligibility) {
      eligibility.set(nodeId, isSponsorable);
    }

    partial ||= batch.partial;
  }

  return { eligibility, partial };
}

interface GithubAccountAuth {
  $context: Promise<{ adapter: Pick<DBAdapter, "findMany"> }>;
  api: Pick<typeof auth.api, "getAccessToken">;
}

export function createGithubAccountSource(
  authServer: GithubAccountAuth
): GithubAccountSource {
  return {
    getAccessToken: async (userId) => {
      const { adapter } = await authServer.$context;

      const links = await adapter.findMany<Pick<Account, "id" | "updatedAt">>({
        model: "account",
        where: [
          { field: "userId", value: userId },
          { field: "providerId", value: "github" },
          { field: "accessToken", operator: "ne", value: null },
        ],
        select: ["id", "updatedAt"],
      });

      const [account] = links.toSorted(
        (a, b) =>
          b.updatedAt.getTime() - a.updatedAt.getTime() ||
          a.id.localeCompare(b.id)
      );

      if (!account) {
        throw new GithubReconnectRequiredError();
      }

      // Better Auth expects the local account row ID, not GitHub's numeric ID.
      const { accessToken } = await authServer.api.getAccessToken({
        body: { userId, accountId: account.id },
      });

      if (!accessToken) {
        throw new GithubReconnectRequiredError();
      }

      return accessToken;
    },
  };
}

export function createGithubStarredRepoSource(
  githubApiClient: GithubApiClient = productionGithubApiClient
): GithubStarredRepoSource {
  return {
    list: async (accessToken): Promise<GithubStarredRepoList> => {
      const repos = await fetchAllStarredRepos(githubApiClient, accessToken);

      const { eligibility, partial } = await fetchSponsorshipEligibility(
        githubApiClient,
        accessToken,
        repos
      );

      const hasUnknownAttributes = repos.some(hasUnknownRestAttributes);

      return {
        repos: repos.map((repo) =>
          translateGithubStarredRepo(repo, eligibility)
        ),
        partial: partial || hasUnknownAttributes,
      };
    },
  };
}

export function createStarRepository(
  store: StarRecordStore,
  createId: () => string = () => crypto.randomUUID()
): StarRepository {
  return {
    reconcile: async (userId, repos, complete) => {
      await store.reconcile(
        userId,
        repos.map((repo) => createStarRecord(userId, repo, createId)),
        complete
      );
    },
  };
}

function createStarRecord(
  userId: string,
  repo: StarredRepo,
  createId: () => string
): StarRecord {
  return { id: createId(), isStarred: true, userId, ...repo };
}

// D1 permits 100 bound values per statement. Each star binds every column.
const starsPerStatement = Math.floor(
  100 / Object.keys(getTableColumns(star)).length
);

const databaseStarRecordStore: StarRecordStore = {
  reconcile: async (userId, records, complete) => {
    const syncId = crypto.randomUUID();
    const syncedAt = new Date();
    const statements: BatchItem<"sqlite">[] = [];

    for (let offset = 0; offset < records.length; offset += starsPerStatement) {
      const rows = records.slice(offset, offset + starsPerStatement);
      statements.push(createUpsertStarsQuery(rows, syncId, syncedAt));
    }

    if (complete) {
      statements.push(createMarkMissingStarsQuery(userId, syncId));
    }

    const [first, ...rest] = [
      ...statements,
      recordSyncOutcome(userId, { complete, syncedAt }),
    ];

    // A single D1 batch commits the snapshot, reconciliation and outcome together.
    await db.batch([first, ...rest]);
  },
};

function createUpsertStarsQuery(
  records: readonly StarRecord[],
  syncId: string,
  syncedAt: Date
) {
  return db
    .insert(star)
    .values(
      records.map((record) => ({
        ...record,
        searchName: caseFold(record.name.normalize()),
        searchDescription:
          record.description === null
            ? null
            : caseFold(record.description.normalize()),
        syncId,
        syncedAt,
      }))
    )
    .onConflictDoUpdate({
      target: [star.userId, star.githubRepoId],
      set: {
        name: sql`excluded.name`,
        fullName: sql`excluded.full_name`,
        ownerLogin: sql`excluded.owner_login`,
        description: sql`excluded.description`,
        searchName: sql`excluded.search_name`,
        searchDescription: sql`excluded.search_description`,
        htmlUrl: sql`excluded.html_url`,
        language: sql`excluded.language`,
        isPrivate: sql`excluded.is_private`,
        visibility: sql`excluded.visibility`,
        isFork: sql`excluded.is_fork`,
        isTemplate: sql`excluded.is_template`,
        isArchived: sql`excluded.is_archived`,
        isMirror: sql`excluded.is_mirror`,
        isSponsorable: sql`excluded.is_sponsorable`,
        stargazersCount: sql`excluded.stargazers_count`,
        githubCreatedAt: sql`coalesce(excluded.github_created_at, ${star.githubCreatedAt})`,
        starredAt: sql`excluded.starred_at`,
        isStarred: sql`excluded.is_starred`,
        syncId: sql`excluded.sync_id`,
        syncedAt: sql`excluded.synced_at`,
      },
    });
}

function createMarkMissingStarsQuery(userId: string, syncId: string) {
  return db
    .update(star)
    .set({ isStarred: false })
    .where(
      and(
        eq(star.userId, userId),
        eq(star.isStarred, true),
        or(isNull(star.syncId), ne(star.syncId, syncId))
      )
    );
}

const starRepository = createStarRepository(databaseStarRecordStore);

export const manualStarSync = createManualStarSync({
  account: createGithubAccountSource(auth),
  github: createGithubStarredRepoSource(),
  stars: starRepository,
});
