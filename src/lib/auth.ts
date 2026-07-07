import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { betterAuth } from "better-auth/minimal";
import { tanstackStartCookies } from "better-auth/tanstack-start";

import { env } from "#/config/env.ts";
import { db } from "#/db/index.ts";
import * as schema from "#/db/schema.ts";
import { redis } from "#/lib/redis.ts";

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema,
  }),
  secondaryStorage: {
    get: async (key) => {
      const value = await redis.get(key);
      if (value === null || value === undefined) {
        return null;
      }
      if (typeof value === "string") {
        return value;
      }
      return JSON.stringify(value);
    },
    set: async (key, value, ttl) => {
      await (ttl ? redis.set(key, value, { ex: ttl }) : redis.set(key, value));
    },
    delete: async (key) => {
      await redis.del(key);
    },
  },
  plugins: [tanstackStartCookies()],
  socialProviders: {
    github: {
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
      scope: ["read:user", "user:email", "repo"],
    },
  },
});
