import type { RepositoryVisibility } from "#/db/schema.ts";

export interface StarredRepo {
  githubRepoId: number;
  name: string;
  fullName: string;
  ownerLogin: string;
  description: string | null;
  htmlUrl: string;
  language: string | null;
  isPrivate: boolean;
  visibility: RepositoryVisibility | null;
  isFork: boolean;
  isTemplate: boolean | null;
  isArchived: boolean;
  isMirror: boolean | null;
  isSponsorable: boolean | null;
  stargazersCount: number;
  githubCreatedAt: Date | null;
  starredAt: Date;
}

export interface GithubAccountSource {
  getAccessToken: (userId: string) => Promise<string>;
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

export class GithubReconnectRequiredError extends Error {
  constructor() {
    super("Sign out and sign in with GitHub again to reconnect your account.");
    this.name = "GithubReconnectRequiredError";
  }
}

export function createManualStarSync({
  account,
  github,
  stars,
}: ManualStarSyncDependencies): ManualStarSync {
  return async (userId) => {
    const accessToken = await account.getAccessToken(userId);

    const { repos, partial } = await github.list(accessToken);
    await stars.reconcile(userId, repos, !partial);

    return { count: repos.length, partial };
  };
}
