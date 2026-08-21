import { createEnv } from "@t3-oss/env-core";
import type { StandardSchemaDictionary } from "@t3-oss/env-core";
import { z } from "zod";

const client = {} satisfies StandardSchemaDictionary;

const server = {
  DATABASE_URL: z.url(),
  SERVER_URL: z.url().optional(),
  BETTER_AUTH_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(1),
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),

  UPSTASH_REDIS_REST_URL: z.url(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),

  NODE_ENV: z
    .enum(["development", "test", "production"])
    .optional()
    .default("development"),
} satisfies StandardSchemaDictionary;

/**
 * Server vars always come from `process.env` (workerd exposes `.env`/wrangler
 * vars there via `nodejs_compat`, never on `import.meta.env`).
 */
function serverRuntimeEnv<T extends StandardSchemaDictionary>(
  schema: T
): Record<keyof T, string | undefined>;
function serverRuntimeEnv(schema: StandardSchemaDictionary) {
  return Object.fromEntries(
    Object.keys(schema).map((key) => [key, process.env[key]])
  );
}

/**
 * Client vars must come from `import.meta.env` at runtime (Vite statically
 * inlines `VITE_`-prefixed keys into the browser/SSR bundle) so client and
 * server render the same value — reading it from `process.env` instead causes
 * a hydration mismatch (server has it, browser doesn't).
 *
 * `vite.config.ts` itself is plain Node, executed outside Vite's transform,
 * so `import.meta.env` doesn't exist there. It falls back to `process.env`,
 * which `dotenvx run` (see package.json scripts) populates from `.env` for
 * that process — so validation still fails fast there if the var is missing.
 */
function clientRuntimeEnv<T extends StandardSchemaDictionary>(
  schema: T
): Record<keyof T, string | undefined>;
function clientRuntimeEnv(schema: StandardSchemaDictionary) {
  return Object.fromEntries(
    Object.keys(schema).map((key) => [
      key,
      import.meta.env?.[key] ?? process.env[key],
    ])
  );
}

export const env = createEnv({
  client,

  /**
   * The prefix that client-side variables must have. This is enforced both at
   * a type-level and at runtime.
   */
  clientPrefix: "VITE_",

  /**
   * By default, this library will feed the environment variables directly to
   * the Zod validator.
   *
   * This means that if you have an empty string for a value that is supposed
   * to be a number (e.g. `PORT=` in a ".env" file), Zod will incorrectly flag
   * it as a type mismatch violation. Additionally, if you have an empty string
   * for a value that is supposed to be a string with a default value (e.g.
   * `DOMAIN=` in an ".env" file), the default value will never be applied.
   *
   * In order to solve these issues, we recommend that all new projects
   * explicitly specify this option as true.
   */
  emptyStringAsUndefined: true,

  server,

  runtimeEnvStrict: {
    ...serverRuntimeEnv(server),
    ...clientRuntimeEnv(client),
  },
});

export type Env = typeof env;
