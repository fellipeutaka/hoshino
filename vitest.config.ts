import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { configDefaults, defineConfig } from "vitest/config";

import type { Env } from "#/config/env.ts";

const env = {
  DATABASE_URL: "postgres://postgres:postgres@db.localtest.me:4445/hoshino",
  BETTER_AUTH_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: "vitest-test-secret",
  GITHUB_CLIENT_ID: "vitest-client-id",
  GITHUB_CLIENT_SECRET: "vitest-client-secret",
  NODE_ENV: "test",
} satisfies Env;

const workersTests = ["tests/**/*.workers.test.ts"];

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
            main: "./src/server/auth-storage.ts",
            miniflare: {
              compatibilityDate: "2025-09-02",
              compatibilityFlags: ["nodejs_compat", "enable_ctx_exports"],
              additionalUnboundDurableObjects: [
                { className: "AuthStorage", useSQLite: true },
              ],
            },
          }),
        ],
        test: { name: "workers", include: workersTests, env },
      },
    ],
  },
});
