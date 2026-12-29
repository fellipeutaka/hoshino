import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { createGithubStarredRepoSource } from "#/server/stars/manual-sync-adapters.ts";
import type {
  GithubApiClient,
  GithubApiPayload,
  GithubApiResponse,
} from "#/server/stars/manual-sync-adapters.ts";
import { createManualStarSync } from "#/server/stars/manual-sync.ts";
import type {
  GithubStarredRepoSource,
  ManualStarSync,
  StarRepository,
  StarredRepo,
} from "#/server/stars/manual-sync.ts";

import { githubStarredRepo, sixPageGithub } from "./fixtures/github-stars.ts";

const secondGithubStarredRepo = {
  ...githubStarredRepo,
  starred_at: "2026-08-19T12:00:00.000Z",
  repo: {
    ...githubStarredRepo.repo,
    id: 43,
    node_id: "MDEwOlJlcG9zaXRvcnk0Mw==",
    name: "another-repo",
    full_name: "fellipeutaka/another-repo",
    html_url: "https://github.com/fellipeutaka/another-repo",
  },
};

function createGithubResponse(
  data: GithubApiPayload,
  options: {
    headers?: Record<string, string>;
    status?: number;
    statusText?: string;
  } = {}
): GithubApiResponse {
  return {
    data,
    status: options.status ?? 200,
    statusText: options.statusText ?? "OK",
    headers: options.headers ?? {},
  };
}

function createResponseSequence(
  responses: readonly GithubApiResponse[],
  requestedUrls: string[]
): GithubApiClient["get"] {
  return async (url) => {
    requestedUrls.push(url);
    const response = responses[requestedUrls.length - 1];

    if (!response) {
      throw new Error("Test response sequence was exhausted");
    }

    return await Promise.resolve(response);
  };
}

function createTestSync(
  github: GithubStarredRepoSource,
  reconcile: StarRepository["reconcile"]
): ManualStarSync {
  return createManualStarSync({
    account: {
      getAccessToken: async () => {
        await Promise.resolve();

        return "server-only-token";
      },
    },
    github,
    stars: { reconcile },
  });
}

const rateLimitResponses: {
  headers: Record<string, string>;
  status: number;
  statusText: string;
}[] = [
  {
    headers: {},
    status: 429,
    statusText: "Too Many Requests",
  },
  {
    headers: { "x-ratelimit-remaining": "0" },
    status: 403,
    statusText: "Forbidden",
  },
  {
    headers: {},
    status: 403,
    statusText: "Forbidden",
  },
];

const syncedRepo = {
  githubRepoId: 42,
  name: "hoshino",
  fullName: "fellipeutaka/hoshino",
  ownerLogin: "fellipeutaka",
  description: "A starred repository catalog.",
  htmlUrl: "https://github.com/fellipeutaka/hoshino",
  language: "TypeScript",
  isPrivate: false,
  visibility: "public",
  isFork: false,
  isTemplate: false,
  isArchived: false,
  isMirror: false,
  isSponsorable: null,
  stargazersCount: 7,
  githubCreatedAt: new Date("2025-06-18T04:45:00Z"),
  starredAt: new Date("2026-08-20T12:00:00.000Z"),
} satisfies StarredRepo;

const githubGraphqlRequestSchema = z.object({
  query: z.string(),
  variables: z.object({ ids: z.array(z.string()) }),
});

describe("Manual Star Sync", () => {
  it("reconciles 501 starred repositories as a complete snapshot after six pages", async () => {
    const requests: string[] = [];
    const reconcile = vi.fn<StarRepository["reconcile"]>();

    const sync = createTestSync(
      createGithubStarredRepoSource({
        ...sixPageGithub(requests),
        post: async (_url, body) => {
          const { variables } = githubGraphqlRequestSchema.parse(body);

          const nodes = variables.ids.map((id) => ({
            id,
            hasSponsorshipsEnabled: true,
          }));

          return await Promise.resolve(
            createGithubResponse({ data: { nodes } })
          );
        },
      }),
      reconcile
    );

    await expect(sync("user-123")).resolves.toStrictEqual({
      count: 501,
      partial: false,
    });
    expect(requests).toHaveLength(6);
    expect(reconcile).toHaveBeenCalledExactlyOnceWith(
      "user-123",
      expect.any(Array),
      true
    );

    const [[, repos]] = reconcile.mock.calls;

    expect(new Set(repos.map((repo) => repo.githubRepoId)).size).toBe(501);
  });

  it("persists a one-page result when the next link is absent", async () => {
    const requestedUserIds: string[] = [];
    const receivedTokens: string[] = [];
    const requestedUrls: string[] = [];

    const persisted: {
      userId: string;
      repos: readonly StarredRepo[];
      complete: boolean;
    }[] = [];

    const sync = createManualStarSync({
      account: {
        getAccessToken: async (userId) => {
          requestedUserIds.push(userId);
          await Promise.resolve();

          return "server-only-token";
        },
      },
      github: createGithubStarredRepoSource({
        get: async (url, options) => {
          requestedUrls.push(url);
          receivedTokens.push(options.headers.Authorization ?? "");
          await Promise.resolve();

          return createGithubResponse([githubStarredRepo]);
        },
      }),
      stars: {
        reconcile: async (userId, repos, complete) => {
          persisted.push({ userId, repos, complete });
          await Promise.resolve();
        },
      },
    });

    await expect(sync("user-123")).resolves.toStrictEqual({
      count: 1,
      partial: true,
    });

    expect(requestedUserIds).toStrictEqual(["user-123"]);
    expect(receivedTokens).toStrictEqual(["Bearer server-only-token"]);
    expect(requestedUrls).toStrictEqual([
      "https://api.github.com/user/starred?per_page=100",
    ]);
    expect(persisted).toStrictEqual([
      {
        userId: "user-123",
        repos: [syncedRepo],
        complete: false,
      },
    ]);
  });

  it("marks a complete snapshot for repository reconciliation", async () => {
    const reconciled: {
      userId: string;
      repos: readonly StarredRepo[];
      complete: boolean;
    }[] = [];

    const sync = createManualStarSync({
      account: {
        getAccessToken: async () => await Promise.resolve("server-only-token"),
      },
      github: {
        list: async () =>
          await Promise.resolve({ repos: [syncedRepo], partial: false }),
      },
      stars: {
        reconcile: async (userId, repos, complete) => {
          reconciled.push({ userId, repos, complete });
          await Promise.resolve();
        },
      },
    });

    await expect(sync("user-123")).resolves.toStrictEqual({
      count: 1,
      partial: false,
    });

    expect(reconciled).toStrictEqual([
      { userId: "user-123", repos: [syncedRepo], complete: true },
    ]);
  });

  it("enriches sponsorship eligibility through the GitHub GraphQL API", async () => {
    const requestedBodies: GithubApiPayload[] = [];

    const source = createGithubStarredRepoSource({
      get: async () => {
        await Promise.resolve();

        return createGithubResponse([githubStarredRepo]);
      },
      post: async (url, body) => {
        requestedBodies.push(body);

        expect(url).toBe("https://api.github.com/graphql");

        await Promise.resolve();

        return createGithubResponse({
          data: {
            nodes: [
              {
                id: "MDEwOlJlcG9zaXRvcnk0Mg==",
                hasSponsorshipsEnabled: true,
              },
            ],
          },
        });
      },
    });

    await expect(source.list("server-only-token")).resolves.toStrictEqual({
      partial: false,
      repos: [
        {
          ...syncedRepo,
          isSponsorable: true,
        },
      ],
    });
    expect(requestedBodies).toHaveLength(1);

    const [requestBody] = requestedBodies;
    const parsedRequestBody = githubGraphqlRequestSchema.safeParse(requestBody);

    if (!parsedRequestBody.success) {
      throw new Error("Expected a GraphQL request object");
    }

    expect(parsedRequestBody.data.variables.ids).toStrictEqual([
      "MDEwOlJlcG9zaXRvcnk0Mg==",
    ]);
    expect(parsedRequestBody.data.query).toContain(
      "RepositorySponsorshipEligibility"
    );
  });

  it("saves base repository facts as a partial sync when only sponsorship is limited", async () => {
    const reconcile = vi.fn<StarRepository["reconcile"]>();

    const sync = createTestSync(
      createGithubStarredRepoSource({
        get: createResponseSequence(
          [createGithubResponse([githubStarredRepo])],
          []
        ),
        post: async () =>
          await Promise.resolve(
            createGithubResponse(
              { message: "You have exceeded a secondary rate limit." },
              { status: 429, statusText: "Too Many Requests" }
            )
          ),
      }),
      reconcile
    );

    await expect(sync("user-123")).resolves.toStrictEqual({
      count: 1,
      partial: true,
    });
    expect(reconcile).toHaveBeenCalledExactlyOnceWith(
      "user-123",
      [syncedRepo],
      false
    );
  });

  it("preserves repositories with unknown sponsorship data when enrichment fails", async () => {
    const source = createGithubStarredRepoSource({
      get: async () => {
        await Promise.resolve();

        return createGithubResponse([githubStarredRepo]);
      },
      post: async () => {
        await Promise.resolve();

        return createGithubResponse(
          { message: "GraphQL unavailable" },
          { status: 503, statusText: "Service Unavailable" }
        );
      },
    });

    await expect(source.list("server-only-token")).resolves.toStrictEqual({
      partial: true,
      repos: [syncedRepo],
    });
  });

  it("preserves unknown optional repository attributes", async () => {
    const source = createGithubStarredRepoSource({
      get: async () => {
        await Promise.resolve();

        const {
          created_at: _createdAt,
          is_template: _isTemplate,
          mirror_url: _mirrorUrl,
          ...repoWithoutOptionalAttributes
        } = githubStarredRepo.repo;

        return createGithubResponse([
          {
            ...githubStarredRepo,
            repo: repoWithoutOptionalAttributes,
          },
        ]);
      },
      post: async () => {
        await Promise.resolve();

        return createGithubResponse({
          data: {
            nodes: [
              {
                id: githubStarredRepo.repo.node_id,
                hasSponsorshipsEnabled: false,
              },
            ],
          },
        });
      },
    });

    await expect(source.list("server-only-token")).resolves.toStrictEqual({
      partial: true,
      repos: [
        {
          ...syncedRepo,
          githubCreatedAt: null,
          isTemplate: null,
          isMirror: null,
          isSponsorable: false,
        },
      ],
    });
  });

  it("follows the next link and persists every page through the public operation", async () => {
    const requestedUrls: string[] = [];

    const persisted: {
      userId: string;
      repos: readonly StarredRepo[];
    }[] = [];

    const responses: GithubApiResponse[] = [
      createGithubResponse([githubStarredRepo], {
        headers: {
          link: '<https://api.github.com/user/starred?page=2&per_page=100>; rel="next"',
        },
      }),
      createGithubResponse([secondGithubStarredRepo]),
    ];

    const sync = createTestSync(
      createGithubStarredRepoSource({
        get: createResponseSequence(responses, requestedUrls),
      }),
      async (userId, repos) => {
        persisted.push({ userId, repos });
        await Promise.resolve();
      }
    );

    await expect(sync("user-123")).resolves.toStrictEqual({
      count: 2,
      partial: true,
    });

    expect(requestedUrls).toStrictEqual([
      "https://api.github.com/user/starred?per_page=100",
      "https://api.github.com/user/starred?page=2&per_page=100",
    ]);
    expect(persisted).toStrictEqual([
      {
        userId: "user-123",
        repos: [
          syncedRepo,
          {
            ...syncedRepo,
            githubRepoId: 43,
            name: "another-repo",
            fullName: "fellipeutaka/another-repo",
            htmlUrl: "https://github.com/fellipeutaka/another-repo",
            starredAt: new Date("2026-08-19T12:00:00.000Z"),
          },
        ],
      },
    ]);
  });

  it("rejects a malformed page before persisting any page", async () => {
    const persistedCatalog: StarredRepo[] = [syncedRepo];
    const readCatalog = () => [...persistedCatalog];
    let persistenceCalls = 0;
    const requestedUrls: string[] = [];

    const responses: GithubApiResponse[] = [
      createGithubResponse([githubStarredRepo], {
        headers: {
          link: '<https://api.github.com/user/starred?page=2&per_page=100>; rel="next"',
        },
      }),
      createGithubResponse({ malformed: true }),
    ];

    const sync = createTestSync(
      createGithubStarredRepoSource({
        get: createResponseSequence(responses, requestedUrls),
      }),
      async (_userId, repos) => {
        persistenceCalls += 1;
        persistedCatalog.splice(0, persistedCatalog.length, ...repos);
        await Promise.resolve();
      }
    );

    await expect(sync("user-123")).rejects.toThrow(
      "GitHub API returned malformed starred repository page"
    );

    expect(requestedUrls).toHaveLength(2);
    expect(persistenceCalls).toBe(0);
    expect(readCatalog()).toStrictEqual([syncedRepo]);
  });

  it("hides request credentials and leaves the previous catalog untouched when a later page fails", async () => {
    const persistedCatalog: StarredRepo[] = [syncedRepo];
    const readCatalog = () => [...persistedCatalog];
    let persistenceCalls = 0;
    const requestedUrls: string[] = [];

    const sync = createTestSync(
      createGithubStarredRepoSource({
        get: async (url) => {
          requestedUrls.push(url);

          if (requestedUrls.length === 2) {
            throw new Error("Network failure with Bearer server-only-token");
          }

          await Promise.resolve();

          return createGithubResponse([githubStarredRepo], {
            headers: {
              link: '<https://api.github.com/user/starred?page=2&per_page=100>; rel="next"',
            },
          });
        },
      }),
      async (_userId, repos) => {
        persistenceCalls += 1;
        persistedCatalog.splice(0, persistedCatalog.length, ...repos);
        await Promise.resolve();
      }
    );

    await expect(sync("user-123")).rejects.toThrow(/^GitHub connection lost$/u);

    expect(requestedUrls).toHaveLength(2);
    expect(persistenceCalls).toBe(0);
    expect(readCatalog()).toStrictEqual([syncedRepo]);
  });

  it("rejects a non-success response without persisting or retrying", async () => {
    let requestCount = 0;
    let persistenceCalls = 0;
    const requestedUrls: string[] = [];

    const responses: GithubApiResponse[] = [
      createGithubResponse([githubStarredRepo], {
        headers: {
          link: '<https://api.github.com/user/starred?page=2&per_page=100>; rel="next"',
        },
      }),
      createGithubResponse(
        { message: "upstream failure" },
        {
          status: 500,
          statusText: "Upstream error with Bearer server-only-token",
        }
      ),
    ];

    const sync = createTestSync(
      createGithubStarredRepoSource({
        get: async (url) => {
          requestedUrls.push(url);
          requestCount += 1;
          await Promise.resolve();
          const response = responses[requestCount - 1];

          if (!response) {
            throw new Error("Test response sequence was exhausted");
          }

          return response;
        },
      }),
      async () => {
        persistenceCalls += 1;
        await Promise.resolve();
      }
    );

    await expect(sync("user-123")).rejects.toThrow(
      /^GitHub API request failed: 500$/u
    );

    expect(requestCount).toBe(2);
    expect(requestedUrls).toHaveLength(2);
    expect(persistenceCalls).toBe(0);
  });

  it.each(rateLimitResponses)(
    "rejects a rate-limit response ($status) without a success count",
    async ({ headers, status, statusText }) => {
      let persistenceCalls = 0;

      const sync = createTestSync(
        createGithubStarredRepoSource({
          get: async () => {
            await Promise.resolve();

            return createGithubResponse(
              { message: "API rate limit exceeded" },
              { headers, status, statusText }
            );
          },
        }),
        async () => {
          persistenceCalls += 1;
          await Promise.resolve();
        }
      );

      await expect(sync("user-123")).rejects.toThrow(
        "GitHub API rate limit exceeded"
      );
      expect(persistenceCalls).toBe(0);
    }
  );

  it("completes an empty result with a zero count", async () => {
    const persisted: {
      userId: string;
      repos: readonly StarredRepo[];
    }[] = [];

    const sync = createTestSync(
      createGithubStarredRepoSource({
        get: async () => {
          await Promise.resolve();

          return createGithubResponse([]);
        },
      }),
      async (userId, repos) => {
        persisted.push({ userId, repos });
        await Promise.resolve();
      }
    );

    await expect(sync("user-123")).resolves.toStrictEqual({
      count: 0,
      partial: false,
    });
    expect(persisted).toStrictEqual([{ userId: "user-123", repos: [] }]);
  });
});
