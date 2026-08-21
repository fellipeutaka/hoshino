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
  isTemplate: boolean;
  isArchived: boolean;
  stargazersCount: number;
  starredAt: Date;
}

export interface GithubAccountSource {
  getAccessToken: (userId: string) => Promise<string | null>;
}

export interface GithubStarredRepoSource {
  list: (accessToken: string) => Promise<readonly StarredRepo[]>;
}

export interface StarRepository {
  upsert: (userId: string, repos: readonly StarredRepo[]) => Promise<void>;
}

export interface ManualStarSyncDependencies {
  account: GithubAccountSource;
  github: GithubStarredRepoSource;
  stars: StarRepository;
}

export interface ManualStarSyncResult {
  count: number;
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

    const repos = await github.list(accessToken);
    await stars.upsert(userId, repos);

    return { count: repos.length };
  };
}
