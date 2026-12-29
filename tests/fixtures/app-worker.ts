import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";

import { readD1Migrations } from "@cloudflare/vitest-plugin";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import type { MiniflareOptions, Request as WorkerRequest } from "miniflare";
import { z } from "zod";

import { githubOAuthPayload } from "./github-oauth.ts";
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

function githubResponse(
  request: WorkerRequest,
  star: typeof githubStarredRepo
) {
  const { origin, pathname } = new URL(request.url);

  switch (origin + pathname) {
    case "https://api.github.com/user/starred": {
      return WorkerResponse.json([star]);
    }

    case "https://api.github.com/graphql": {
      const nodes = [{ id: star.repo.node_id, hasSponsorshipsEnabled: false }];

      return WorkerResponse.json({ data: { nodes } });
    }

    default: {
      return WorkerResponse.json(githubOAuthPayload(request.url));
    }
  }
}

export function workerOptions(
  origin: string,
  star = githubStarredRepo,
  { mcp = false, port }: { mcp?: boolean; port?: number } = {}
): MiniflareOptions {
  const { mainModule } = config.manifest;

  return {
    cf: false,
    port,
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
            GITHUB_CLIENT_ID: { type: "text", value: "test-client" },
            GITHUB_CLIENT_SECRET: { type: "text", value: "test-secret" },
          },
        },
        dev: {
          outboundService: {
            type: "fetcher",
            handler: (request) => githubResponse(request, star),
          },
        },
      },
    ],
  };
}

const migrations = await readD1Migrations("./drizzle");
const migrationQueries = migrations.flatMap(({ queries }) => queries);

export async function startWorker(
  origin: string,
  context: TestContext | typeof test = test,
  star?: typeof githubStarredRepo,
  options?: Parameters<typeof workerOptions>[2]
) {
  const app = new Miniflare(workerOptions(origin, star, options));
  context.after(async () => {
    await app.dispose();
  });

  const db = await app.getD1Database("DB");
  await db.batch(migrationQueries.map((sql) => db.prepare(sql)));

  return app;
}
