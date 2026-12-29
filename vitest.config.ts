import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { configDefaults, defineConfig } from "vitest/config";

import type { Env } from "#/config/env.ts";

const env = {
  BETTER_AUTH_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: "vitest-test-secret",
  GITHUB_CLIENT_ID: "vitest-client-id",
  GITHUB_CLIENT_SECRET: "vitest-client-secret",
  HOSHINO_MCP: "0",
  HOSHINO_MCP_WRITES: "0",
  NODE_ENV: "test",
} satisfies Env;

const workersTests = [
  "tests/**/*.workers.test.ts",
  "tests/*-rpc.test.ts",
  "tests/github-oauth.test.ts",
  "tests/manual-star-sync.test.ts",
  "tests/star-repository.test.ts",
];

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          env,
          environment: "node",
          exclude: [...configDefaults.exclude, ...workersTests],
        },
      },
      {
        extends: true,
        plugins: [
          cloudflareTest({
            config: true,
            miniflare: {
              // Vitest 5 probes node:inspector in each test worker.
              compatibilityFlags: ["enable_nodejs_inspector_module"],
              bindings: { ...env, MANUAL_SYNC_COOLDOWN_SECONDS: 30 },
              d1Databases: { DB: "hoshino-test" },
            },
            main: "./src/server/auth-storage.ts",
          }),
        ],
        test: {
          name: "workers",
          include: workersTests,
          env,
          provide: { migrations: await readD1Migrations("./drizzle") },
        },
      },
    ],
  },
});
