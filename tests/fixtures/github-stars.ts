import type {
  GithubApiClient,
  GithubApiResponse,
} from "#/server/stars/manual-sync-adapters.ts";

export const githubStarredRepo = {
  starred_at: "2026-08-20T12:00:00.000Z",
  repo: {
    id: 42,
    node_id: "MDEwOlJlcG9zaXRvcnk0Mg==",
    name: "hoshino",
    full_name: "fellipeutaka/hoshino",
    owner: { login: "fellipeutaka" },
    description: "A starred repository catalog.",
    html_url: "https://github.com/fellipeutaka/hoshino",
    language: "TypeScript",
    private: false,
    visibility: "public",
    fork: false,
    is_template: false,
    archived: false,
    mirror_url: null,
    stargazers_count: 7,
    created_at: "2025-06-18T04:45:00Z",
  },
};

export function sixPageGithub(
  requests: string[],
  failure?: GithubApiResponse
): GithubApiClient {
  return {
    get: async (url) => {
      requests.push(url);
      const page = Number(new URL(url).searchParams.get("page") ?? 1);

      if (requests.length > 6 || page > 6) {
        throw new Error("Unexpected extra GitHub request");
      }

      if (page === 6 && failure) {
        return failure;
      }

      const headers: Record<string, string> = {};

      if (page < 6) {
        headers.Link = `<https://api.github.com/user/starred?per_page=100&page=${page + 1}>; rel="next"`;
      }

      const data = Array.from({ length: page === 6 ? 1 : 100 }, (_, index) => {
        const id = (page - 1) * 100 + index + 1;

        return {
          ...githubStarredRepo,
          repo: {
            ...githubStarredRepo.repo,
            id,
            node_id: `node-${id}`,
            name: `repo-${id}`,
          },
        };
      });

      return await Promise.resolve({
        status: 200,
        statusText: "OK",
        headers,
        data,
      });
    },
  };
}
