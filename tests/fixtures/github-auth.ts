import { symmetricDecrypt } from "better-auth/crypto";
import { applyD1Migrations, reset } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import { expect, inject, vi } from "vitest";
import { z } from "zod";

import { env } from "#/config/env.ts";
import { db } from "#/db/index.ts";
import { auth } from "#/server/auth.ts";

declare module "vitest" {
  interface ProvidedContext {
    migrations: D1Migration[];
  }
}

export async function resetDatabase() {
  await reset();
  await applyD1Migrations(db.$client, inject("migrations"));
}

export const accessToken = "synthetic-github-access";
export const refreshToken = "synthetic-github-refresh";
export const rotatedAccess = "rotated-synthetic-access";
export const rotatedRefresh = "rotated-synthetic-refresh";
const firstGithub = { id: 123, login: "alice", accessToken, refreshToken };
export const secondGithub = {
  id: 456,
  login: "alice-work",
  accessToken: "second-synthetic-access",
  refreshToken: "second-synthetic-refresh",
};

export function stubSignIn(github = firstGithub, address?: string) {
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL) =>
      await Promise.resolve(githubResponse(input, github, address))
  );
}

export function githubResponse(
  input: RequestInfo | URL,
  github = firstGithub,
  email = "alice@example.com"
) {
  const url = input instanceof Request ? input.url : String(input);
  switch (url) {
    case "https://github.com/login/oauth/access_token": {
      return Response.json({
        access_token: github.accessToken,
        refresh_token: github.refreshToken,
        scope: "repo",
        token_type: "bearer",
      });
    }
    case "https://api.github.com/user": {
      return Response.json({ id: github.id, login: github.login, email });
    }
    case "https://api.github.com/user/emails": {
      return Response.json([{ email, verified: true, primary: true }]);
    }
    default: {
      throw new Error("Unexpected external request");
    }
  }
}

export async function decrypt(data: string) {
  return await symmetricDecrypt({ key: env.BETTER_AUTH_SECRET, data });
}

function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

export async function expectNoCredentials(response: Response) {
  const output =
    JSON.stringify([...response.headers]) + (await response.clone().text());
  for (const secret of [
    accessToken,
    refreshToken,
    rotatedAccess,
    rotatedRefresh,
    secondGithub.accessToken,
    secondGithub.refreshToken,
    env.GITHUB_CLIENT_SECRET,
    env.BETTER_AUTH_SECRET,
  ]) {
    expect(output).not.toContain(secret);
  }
  expect(cookies(response)).not.toContain("account_data");
}

export async function request(
  path: string,
  cookie = "",
  body?: Record<string, string>
) {
  const response = await auth.handler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        origin: env.BETTER_AUTH_URL,
        "content-type": "application/json",
        cookie,
      },
      body: JSON.stringify(body),
    })
  );
  await expectNoCredentials(response);
  return response;
}

export async function callbackRequest() {
  const start = await request("sign-in/social", "", {
    provider: "github",
    callbackURL: "/",
  });
  const { url } = z.object({ url: z.url() }).parse(await start.json());
  const { searchParams } = new URL(url);
  expect(searchParams.get("scope")?.split(" ")).toContain("repo");
  return await request(
    `callback/github?code=test&state=${searchParams.get("state")}`,
    cookies(start)
  );
}

export async function signIn() {
  const callback = await callbackRequest();
  expect(callback.headers.get("location")).toBe("/");
  return cookies(callback);
}
