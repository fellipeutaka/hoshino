import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

import { createORPCClient, isDefinedError, safe } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { Miniflare, Response as WorkerResponse } from "miniflare";
import { z } from "zod";

import type { client } from "#/lib/orpc.ts";

import { cookies } from "./github-oauth.ts";

export function assertNoStore(response: WorkerResponse) {
  assert.match(
    response.headers.get("cache-control") ?? "",
    /(?:^|,)\s*no-store\s*(?:,|$)/iu
  );
}

export async function githubCallback(
  app: Miniflare,
  origin: string,
  result: { code: string } | { error: string }
) {
  const response = await app.dispatchFetch(
    `${origin}/api/auth/sign-in/social`,
    {
      method: "POST",
      redirect: "manual",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ provider: "github", callbackURL: "/" }),
    }
  );

  assert.equal(response.status, 200);
  assertNoStore(response);
  const { url } = z.object({ url: z.url() }).parse(await response.json());
  const { searchParams } = new URL(url);
  const callback = `${origin}/api/auth/callback/github`;
  assert.equal(searchParams.get("redirect_uri"), callback);

  const state = searchParams.get("state");
  assert.ok(state);

  const query = new URLSearchParams({ state, ...result });

  const redirect = await app.dispatchFetch(`${callback}?${query}`, {
    headers: { cookie: cookies(response) },
    redirect: "manual",
  });

  assertNoStore(redirect);

  return redirect;
}

/** Call the web API as the browser that holds this cookie. */
export function connectRpc(app: Miniflare, origin: string, cookie: string) {
  const link = new RPCLink({
    url: `${origin}/api/rpc`,
    headers: { origin, cookie },
    fetch: async (request) => {
      const response = await app.dispatchFetch(request.url, {
        method: request.method,
        headers: Object.fromEntries(request.headers),
        body: await request.text(),
        redirect: "manual",
      });

      assertNoStore(response);
      assert.equal(response.headers.get("x-robots-tag"), "noindex");

      return new Response(await response.text(), {
        status: response.status,
        headers: Object.fromEntries(response.headers),
      });
    },
  });

  return createORPCClient<typeof client>(link);
}

export async function signIn(
  app: Miniflare,
  origin: string,
  code = "synthetic-code"
) {
  const callback = await githubCallback(app, origin, { code });

  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get("location"), "/");
  const cookie = cookies(callback);
  assert.ok(cookie);

  return { cookie, rpc: connectRpc(app, origin, cookie) };
}

export type Rpc = Awaited<ReturnType<typeof signIn>>["rpc"];

/** Sync again as soon as the cooldown of the previous sync allows it. */
export async function syncAfterCooldown(rpc: Rpc) {
  const { data, error } = await safe(rpc.stars.sync());

  if (isDefinedError(error) && error.code === "SYNC_COOLDOWN") {
    await delay(Date.parse(error.data.retryAt) - Date.now() + 1);

    return await rpc.stars.sync();
  }

  if (error) {
    throw error;
  }

  return data;
}
