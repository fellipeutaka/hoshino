import type { BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { betterAuth } from "better-auth/minimal";
import { validateAuthorizationCode } from "better-auth/oauth2";
import { tanstackStartCookies } from "better-auth/tanstack-start";

import { env } from "#/config/env.ts";
import { db } from "#/db/index.ts";
import * as schema from "#/db/schema.ts";
import { accountDeletion } from "#/server/account-deletion.ts";
import { secondaryStorage } from "#/server/secondary-storage.ts";

const githubOptions = {
  clientId: env.GITHUB_CLIENT_ID,
  clientSecret: env.GITHUB_CLIENT_SECRET,
  scope: ["read:user", "user:email", "repo"],
};

// Keep raw GitHub exchange and profile errors out of authentication logs.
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

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "sqlite",
    schema,
  }),
  secondaryStorage,
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  account: { encryptOAuthTokens: true, storeAccountCookie: false },
  disabledPaths: ["/get-access-token", "/refresh-token"],
  plugins: [githubTokenExchange, accountDeletion, tanstackStartCookies()],
  socialProviders: { github: githubOptions },
});
