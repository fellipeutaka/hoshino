import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";

import { readD1Migrations } from "@cloudflare/vitest-plugin";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import type { MiniflareOptions, Request as WorkerRequest } from "miniflare";
import { z } from "zod";

import { defaultReadLimits, defaultWriteLimits } from "#/config/mcp-limits.ts";
import type { AgentLimits, WriteLimits } from "#/config/mcp-limits.ts";

import { githubIdentity, githubOAuthPayload } from "./github-oauth.ts";
import { githubStarredRepo } from "./github-stars.ts";

const output = ".cloudflare/output/v1/workers/default";
export const syncCooldownSeconds = 1;

const config = z
  .object({
    compatibilityDate: z.string(),
    compatibilityFlags: z.array(z.string()),
    exports: z.object({
      AuthStorage: z.object({
        type: z.literal("durable-object"),
        storage: z.literal("sqlite"),
      }),
    }),
    assets: z
      .object({ runWorkerFirst: z.union([z.boolean(), z.array(z.string())]) })
      .optional(),
    manifest: z.object({ mainModule: z.string() }),
  })
  .parse(JSON.parse(readFileSync(`${output}/worker.config.json`, "utf-8")));

type Json = z.infer<ReturnType<typeof z.json>>;

/**
 * A starred repository as GitHub reports it. Facts can be missing. GitHub
 * reports sponsorship elsewhere, so `sponsorable` stands in for that answer.
 */
export interface GithubStar {
  starred_at: string;
  repo: { node_id: string } & Record<string, Json | undefined>;
}

export async function githubResponse(
  request: WorkerRequest,
  star: GithubStar | readonly GithubStar[]
) {
  const stars = [star].flat();
  const { origin, pathname } = new URL(request.url);

  switch (origin + pathname) {
    case "https://api.github.com/user/starred": {
      return WorkerResponse.json(stars);
    }

    case "https://api.github.com/graphql": {
      const nodes = stars.map(({ repo }) => ({
        id: repo.node_id,
        hasSponsorshipsEnabled: repo.sponsorable === true,
      }));

      return WorkerResponse.json({ data: { nodes } });
    }

    default: {
      const identity = githubIdentity(
        request.headers.get("authorization"),
        await request.text()
      );

      return WorkerResponse.json(
        githubOAuthPayload(
          request.url,
          identity,
          `${identity.login}@example.com`
        )
      );
    }
  }
}

export type GithubHandler = (
  request: WorkerRequest
) => WorkerResponse | Promise<WorkerResponse>;

export interface AgentOptions {
  mcp?: boolean;
  /** Let agents manage tags. */
  writes?: boolean;
  /** Read budgets, defaulting to those of a real build. */
  readLimits?: AgentLimits;
  writeLimits?: WriteLimits;
  /** Receive what the Worker logs. */
  onLog?: (message: string) => void;
}

export function workerOptions(
  origin: string,
  star: GithubStar | readonly GithubStar[] = githubStarredRepo,
  github: GithubHandler = async (request) =>
    await githubResponse(request, star),
  {
    mcp = false,
    writes = false,
    readLimits = defaultReadLimits,
    writeLimits = defaultWriteLimits,
    onLog,
  }: AgentOptions = {}
) {
  const { mainModule } = config.manifest;

  return {
    cf: false,
    ...(onLog && {
      handleStructuredLogs: ({ message }) => {
        onLog(message);
      },
    }),
    workers: [
      {
        config: {
          name: "test",
          compatibilityDate: config.compatibilityDate,
          compatibilityFlags: config.compatibilityFlags,
          exports: config.exports,
          manifest: {
            mainModule,
            modules: {
              [mainModule]: {
                type: "esm",
                contents: readFileSync(
                  `${output}/bundle/${mainModule}`,
                  "utf-8"
                ),
              },
            },
          },
          assets: {
            ...config.assets,
            hasUserWorker: true,
            directory: `${output}/assets`,
          },
          env: {
            DB: { type: "d1", id: "hoshino-test" },
            MANUAL_SYNC_COOLDOWN_SECONDS: {
              type: "json",
              value: syncCooldownSeconds,
            },
            BETTER_AUTH_URL: { type: "text", value: origin },
            BETTER_AUTH_SECRET: {
              type: "text",
              value: "synthetic-secret-used-only-for-domain-tests",
            },
            HOSHINO_MCP: { type: "text", value: mcp ? "1" : "0" },
            HOSHINO_MCP_WRITES: { type: "text", value: writes ? "1" : "0" },
            HOSHINO_MCP_WRITE_LIMITS: { type: "json", value: writeLimits },
            HOSHINO_MCP_READ_LIMITS: { type: "json", value: readLimits },
            GITHUB_CLIENT_ID: { type: "text", value: "test-client" },
            GITHUB_CLIENT_SECRET: { type: "text", value: "test-secret" },
          },
        },
        dev: {
          outboundService: {
            type: "fetcher",
            handler: github,
          },
        },
      },
    ],
  } satisfies MiniflareOptions;
}

const migrations = await readD1Migrations("./drizzle");
const migrationQueries = migrations.flatMap(({ queries }) => queries);

const clients = new WeakMap<Miniflare, () => Promise<void>>();

/**
 * Stop a client before its Worker goes away. Hooks run in the order they were
 * added, so one of its own would come too late for requests still under way.
 */
export function stopBeforeWorker(app: Miniflare, stop: () => Promise<void>) {
  clients.set(app, stop);
}

export async function startWorker(
  origin: string,
  context: TestContext | typeof test = test,
  star?: GithubStar | readonly GithubStar[],
  github?: GithubHandler,
  options?: AgentOptions
) {
  const app = new Miniflare(workerOptions(origin, star, github, options));
  context.after(async () => {
    await clients.get(app)?.();
    await app.dispose();
  });

  const db = await app.getD1Database("DB");
  await db.batch(migrationQueries.map((sql) => db.prepare(sql)));

  return app;
}
