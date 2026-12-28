import { symmetricDecrypt } from "better-auth/crypto";
import { expect, vi } from "vitest";
import { z } from "zod";

import { env } from "#/config/env.ts";
import { auth } from "#/server/auth.ts";

import { firstGithub, githubOAuthPayload, cookies } from "./github-oauth.ts";

export const { accessToken, refreshToken } = firstGithub;

export const rotatedAccess = "rotated-synthetic-access";
export const rotatedRefresh = "rotated-synthetic-refresh";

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
  email?: string
) {
  const url = input instanceof Request ? input.url : String(input);

  return Response.json(githubOAuthPayload(url, github, email));
}

export async function decrypt(data: string) {
  return await symmetricDecrypt({ key: env.BETTER_AUTH_SECRET, data });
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
