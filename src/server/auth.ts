import type {
  BetterAuthPlugin,
  BetterAuthOptions,
  DBAdapterInstance,
} from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { betterAuth } from "better-auth/minimal";
import { validateAuthorizationCode } from "better-auth/oauth2";
import { tanstackStartCookies } from "better-auth/tanstack-start";

import { env } from "#/config/env.ts";
import { db } from "#/db/index.ts";
import * as schema from "#/db/schema.ts";
import { redis } from "#/lib/redis.ts";

const githubOptions = {
  clientId: env.GITHUB_CLIENT_ID,
  clientSecret: env.GITHUB_CLIENT_SECRET,
  scope: ["read:user", "user:email", "repo"],
};

// Better Auth 1.7.1's GitHub provider logs raw exchange errors through its
// global logger. Use its shared OAuth helper and discard provider errors.
const githubTokenExchange: BetterAuthPlugin = {
  id: "github-token-exchange",
  init({ socialProviders }) {
    const github = socialProviders.find(({ id }) => id === "github");
    if (!github) {
      throw new Error("GitHub provider missing");
    }
    const { getUserInfo } = github;
    github.getUserInfo = async (tokens) => {
      try {
        return await getUserInfo(tokens);
      } catch {
        return null;
      }
    };
    github.validateAuthorizationCode = async ({
      code,
      codeVerifier,
      redirectURI,
    }) => {
      try {
        const tokens = await validateAuthorizationCode({
          code,
          codeVerifier,
          redirectURI,
          options: githubOptions,
          tokenEndpoint: "https://github.com/login/oauth/access_token",
        });
        return tokens.accessToken && !tokens.raw?.error ? tokens : null;
      } catch {
        return null;
      }
    };
  },
};

export function createAuth(storage: {
  database: DBAdapterInstance;
  secondaryStorage?: BetterAuthOptions["secondaryStorage"];
}) {
  return betterAuth({
    ...storage,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    account: { encryptOAuthTokens: true, storeAccountCookie: false },
    disabledPaths: ["/get-access-token", "/refresh-token"],
    plugins: [githubTokenExchange, tanstackStartCookies()],
    socialProviders: { github: githubOptions },
  });
}

export const auth = createAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
    schema,
  }),
  secondaryStorage: {
    get: async (key) => await redis.get(key),
    set: async (key, value, ttl) =>
      await redis.set(key, value, ttl ? { ex: ttl } : undefined),
    delete: async (key) => {
      await redis.del(key);
    },
    getAndDelete: async (key) => {
      const value = await redis.get(key);
      if (value) {
        await redis.del(key);
      }
      return value;
    },
    increment: async (key, ttl) => {
      const value = await redis.incr(key);
      if (ttl !== undefined) {
        await redis.expire(key, ttl);
      }
      return value;
    },
  },
});
