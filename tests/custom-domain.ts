import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";

import { Miniflare } from "miniflare";
import { z } from "zod";

const legacy = "https://hoshino.fellipeutaka.workers.dev";
const canonical = "https://hoshino.fellipeutaka.com";
const output = ".cloudflare/output/v1/workers/default";

const config = z
  .object({
    compatibilityDate: z.string(),
    compatibilityFlags: z.array(z.string()),
    exports: z.object({
      AuthStorage: z.object({
        type: z.literal("durable-object"),
        storage: z.literal("sqlite"),
      }),
    }),
    assets: z
      .object({ runWorkerFirst: z.union([z.boolean(), z.array(z.string())]) })
      .optional(),
    manifest: z.object({ mainModule: z.string() }),
  })
  .parse(JSON.parse(readFileSync(`${output}/worker.config.json`, "utf-8")));

function startWorker(origin: string) {
  const { mainModule } = config.manifest;

  return new Miniflare({
    cf: false,
    workers: [
      {
        config: {
          name: "test",
          compatibilityDate: config.compatibilityDate,
          compatibilityFlags: config.compatibilityFlags,
          exports: config.exports,
          manifest: {
            mainModule,
            modules: {
              [mainModule]: {
                type: "esm",
                contents: readFileSync(
                  `${output}/bundle/${mainModule}`,
                  "utf-8"
                ),
              },
            },
          },
          assets: {
            ...config.assets,
            hasUserWorker: true,
            directory: `${output}/assets`,
          },
          env: {
            DB: { type: "d1", id: "hoshino-test" },
            BETTER_AUTH_URL: { type: "text", value: origin },
            BETTER_AUTH_SECRET: {
              type: "text",
              value: "synthetic-secret-used-only-for-domain-tests",
            },
            GITHUB_CLIENT_ID: { type: "text", value: "test-client" },
            GITHUB_CLIENT_SECRET: { type: "text", value: "test-secret" },
          },
        },
        dev: {
          outboundService: {
            type: "fetcher",
            handler: () => {
              throw new Error("Unexpected external request");
            },
          },
        },
      },
    ],
  });
}

const worker = startWorker(canonical);

after(async () => {
  await worker.dispose();
});

void test("an old bookmark redirects to the new home without carrying URL or referrer data", async () => {
  const response = await worker.dispatchFetch(
    `${legacy}/?code=private&state=secret#token`,
    {
      redirect: "manual",
      headers: { referer: "https://example.org/?token=private" },
    }
  );

  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), `${canonical}/#`);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(await response.text(), "");
});

for (const [method, path] of [
  ["GET", "/api/auth/callback/github?code=private&state=secret"],
  ["POST", "/api/auth/callback/github"],
  ["GET", "/api/auth/get-session"],
  ["HEAD", "/api/rpc/stars/list"],
  ["POST", "/api/rpc/stars/sync"],
  ["GET", "/%61pi/auth/callback/github"],
  ["GET", "//example.org/private"],
  ["POST", "/"],
  ["PUT", "/"],
  ["PATCH", "/"],
  ["DELETE", "/"],
  ["OPTIONS", "/"],
]) {
  void test(`the old host rejects ${method} ${path} without redirecting`, async () => {
    const response = await worker.dispatchFetch(legacy + path, {
      method,
      headers: path.startsWith("/api/")
        ? {
            cookie: "session=private",
            "sec-fetch-mode": "navigate",
            "sec-fetch-dest": "document",
          }
        : {},
      redirect: "manual",
    });

    assert.equal(response.status, 410, `${method} ${path}`);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(await response.text(), "");
  });
}

for (const [name, value] of [
  ["Authorization", "Bearer private"],
  ["Proxy-Authorization", "Basic private"],
  ["Cookie", "session=private"],
  ["X-Api-Key", "private"],
  ["Custom-Token", "private"],
  ["Sec-CH-Token", "private"],
  ["Sec-Fetch-Mode", "cors"],
  ["Upgrade", "websocket"],
]) {
  void test(`the old host refuses to redirect requests with ${name}`, async () => {
    const response = await worker.dispatchFetch(legacy, {
      headers: { [name]: value },
      redirect: "manual",
    });

    assert.equal(response.status, 410, name);
    assert.equal(response.headers.get("location"), null);
    assert.equal(await response.text(), "");
  });
}

void test("a HEAD request to the old home also redirects safely", async () => {
  const response = await worker.dispatchFetch(legacy, {
    method: "HEAD",
    redirect: "manual",
  });

  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), `${canonical}/#`);
});

void test("a returning browser can navigate with an old host-only cookie", async () => {
  const response = await worker.dispatchFetch(legacy, {
    headers: {
      accept: "text/html",
      "sec-ch-ua-mobile": "?0",
      cookie: "session=private",
      "sec-fetch-mode": "navigate",
      "sec-fetch-dest": "document",
    },
    redirect: "manual",
  });

  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), `${canonical}/#`);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(await response.text(), "");
});

void test("the canonical origin serves the app, static assets and protected APIs directly", async () => {
  const page = await worker.dispatchFetch(canonical, { redirect: "manual" });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Hoshino/u);

  const icon = await worker.dispatchFetch(`${canonical}/favicon.ico`, {
    redirect: "manual",
  });

  assert.equal(icon.status, 200);
  assert.match(icon.headers.get("content-type") ?? "", /^image\//u);

  const session = await worker.dispatchFetch(
    `${canonical}/api/auth/get-session`,
    { redirect: "manual" }
  );

  assert.equal(session.status, 200);
  assert.equal(await session.json(), null);

  const rpc = await worker.dispatchFetch(`${canonical}/api/rpc/stars/list`, {
    method: "POST",
    body: "{}",
    headers: { "content-type": "application/json" },
    redirect: "manual",
  });

  assert.equal(rpc.status, 401);
});

for (const origin of [legacy, "http://localhost:3000", canonical]) {
  void test(`GitHub OAuth stays on the configured origin ${origin}`, async (t) => {
    const app = startWorker(origin);
    t.after(async () => {
      await app.dispose();
    });

    const home = await app.dispatchFetch(origin, { redirect: "manual" });

    assert.equal(home.status, 200);
    await home.text();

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
    const { url } = z.object({ url: z.url() }).parse(await response.json());
    const { searchParams } = new URL(url);
    const callback = `${origin}/api/auth/callback/github`;
    assert.equal(searchParams.get("redirect_uri"), callback);

    const state = searchParams.get("state");
    assert.ok(state);

    const cookie = response.headers
      .getSetCookie()
      .map((item) => item.split(";")[0])
      .join("; ");

    const query = new URLSearchParams({ state, error: "access_denied" });

    const denied = await app.dispatchFetch(`${callback}?${query}`, {
      headers: { cookie },
      redirect: "manual",
    });

    assert.equal(denied.status, 302);
    assert.equal(
      denied.headers.get("location"),
      `${origin}/api/auth/error?error=access_denied`
    );
  });
}
