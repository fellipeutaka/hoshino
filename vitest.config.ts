import { defineConfig } from "vitest/config";

import type { Env } from "#/config/env.ts";

const env = {
  DATABASE_URL: "postgres://postgres:postgres@db.localtest.me:4445/hoshino",
  BETTER_AUTH_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: "vitest-test-secret",
  GITHUB_CLIENT_ID: "vitest-client-id",
  GITHUB_CLIENT_SECRET: "vitest-client-secret",
  UPSTASH_REDIS_REST_URL: "http://localhost:8079",
  UPSTASH_REDIS_REST_TOKEN: "vitest-test-token",
  NODE_ENV: "test",
} satisfies Env;

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    env,
    environment: "node",
  },
});
