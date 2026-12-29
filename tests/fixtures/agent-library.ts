import type { TestContext } from "node:test";

import { Response as WorkerResponse } from "miniflare";
import type { Request as WorkerRequest } from "miniflare";

import { signIn } from "./app-session.ts";
import { githubResponse, workerOptions } from "./app-worker.ts";
import type { AgentOptions, GithubStar } from "./app-worker.ts";
import {
  firstGithub,
  githubCode,
  githubIdentity,
  secondGithub,
} from "./github-oauth.ts";
import type { GithubIdentity } from "./github-oauth.ts";
import { githubStarredRepo } from "./github-stars.ts";
import {
  approve,
  canonical,
  registerClient,
  startAgentWorker,
} from "./mcp-client.ts";

/** Build a public star. Override GitHub's facts, or leave them out with undefined. */
export function starred(
  id: number,
  fullName: string,
  facts: Partial<GithubStar["repo"]> = {}
): GithubStar {
  const [login, name] = fullName.split("/");

  return {
    ...githubStarredRepo,
    repo: {
      ...githubStarredRepo.repo,
      id,
      node_id: `node-${id}`,
      name,
      full_name: fullName,
      owner: { login },
      html_url: `https://github.com/${fullName}`,
      ...facts,
    },
  };
}

/**
 * Start a Worker whose simulated GitHub gives each account its own stars.
 * Changing the stars has no effect in Hoshino until that account syncs.
 */
export async function startLibraryWorker(
  t: TestContext,
  options?: Omit<AgentOptions, "mcp">
) {
  const stars = new Map<string, readonly GithubStar[]>();
  const failing = new Set<string>();
  const requests: string[] = [];

  const github = async (request: WorkerRequest) => {
    requests.push(request.url);

    const { login } = githubIdentity(request.headers.get("authorization"), "");

    if (failing.has(login)) {
      return new WorkerResponse(null, { status: 503 });
    }

    return await githubResponse(request, stars.get(login) ?? []);
  };

  const app = await startAgentWorker(t, options, github);

  async function owner(
    identity: GithubIdentity,
    ...initial: readonly GithubStar[]
  ) {
    stars.set(identity.login, initial);

    const { cookie, rpc } = await signIn(app, canonical, githubCode(identity));
    await rpc.stars.sync();

    return {
      rpc,
      /** Change what this account stars on GitHub, without syncing. */
      star: (...next: readonly GithubStar[]) => {
        stars.set(identity.login, next);
        failing.delete(identity.login);
      },
      /** Make GitHub unavailable for this account until its stars change. */
      fail: () => {
        failing.add(identity.login);
      },
      /**
       * Connect an agent with these permissions and return its token. Pass a
       * registered client to approve it again instead of adding a new one.
       */
      connect: async (scope = "stars:read", client?: string) => {
        const clientId = client ?? (await registerClient(app));
        const tokens = await approve(app, clientId, cookie, scope);

        return tokens.access_token;
      },
    };
  }

  return {
    app,
    /** Restart as another release would, keeping stored data and GitHub. */
    release: async (next: AgentOptions) => {
      await app.setOptions(
        workerOptions(canonical, undefined, github, { ...options, ...next })
      );
    },
    /** Every request the Worker has sent to GitHub. */
    requests,
    /** Sign in, sync these stars and return ways to act as this account. */
    alice: async (...initial: readonly GithubStar[]) =>
      await owner(firstGithub, ...initial),
    bob: async (...initial: readonly GithubStar[]) =>
      await owner(secondGithub, ...initial),
  };
}
