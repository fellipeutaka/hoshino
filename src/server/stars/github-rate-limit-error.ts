export class GithubRateLimitError extends Error {
  readonly retryAt?: string;

  constructor(retryAt?: string) {
    super("GitHub API rate limit exceeded");
    this.name = "GithubRateLimitError";
    this.retryAt = retryAt;
  }
}
