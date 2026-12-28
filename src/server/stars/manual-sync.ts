export interface StarredRepo {
  githubRepoId: number;
  name: string;
  fullName: string;
  ownerLogin: string;
  description: string | null;
  htmlUrl: string;
  language: string | null;
  isPrivate: boolean;
  isFork: boolean;
  isTemplate: boolean | null;
  isArchived: boolean;
  isMirror: boolean | null;
  isSponsorable: boolean | null;
  stargazersCount: number;
  starredAt: Date;
}

export interface GithubAccountSource {
  getAccessToken: (userId: string) => Promise<string | null>;
}

export class GithubRateLimitError extends Error {
  readonly retryAt?: string;

  constructor(retryAt?: string) {
    super("GitHub API rate limit exceeded");
    this.name = "GithubRateLimitError";
    this.retryAt = retryAt;
  }
}

export interface GithubStarredRepoSource {
  list: (accessToken: string) => Promise<GithubStarredRepoList>;
}

export interface GithubStarredRepoList {
  repos: readonly StarredRepo[];
  partial: boolean;
}

export interface StarRepository {
  reconcile: (
    userId: string,
    repos: readonly StarredRepo[],
    complete: boolean
  ) => Promise<void>;
}

export interface ManualStarSyncDependencies {
  account: GithubAccountSource;
  github: GithubStarredRepoSource;
  stars: StarRepository;
}

export interface ManualStarSyncResult {
  count: number;
  partial: boolean;
}

export type ManualStarSync = (userId: string) => Promise<ManualStarSyncResult>;

export function createManualStarSync({
  account,
  github,
  stars,
}: ManualStarSyncDependencies): ManualStarSync {
  return async (userId) => {
    const accessToken = await account.getAccessToken(userId);

    if (!accessToken) {
      throw new Error("No GitHub account connected");
    }

    const { repos, partial } = await github.list(accessToken);
    await stars.reconcile(userId, repos, !partial);

    return { count: repos.length, partial };
  };
}
