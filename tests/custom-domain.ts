import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { readD1Migrations } from "@cloudflare/vitest-plugin";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { JSDOM } from "jsdom";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import type { MiniflareOptions, Request as WorkerRequest } from "miniflare";
import { z } from "zod";

import type { client } from "#/lib/orpc.ts";

import { cookies, githubOAuthPayload } from "./fixtures/github-oauth.ts";
import { githubStarredRepo } from "./fixtures/github-stars.ts";

const legacy = "https://hoshino.fellipeutaka.workers.dev";
const canonical = "https://hoshino.fellipeutaka.com";
const output = ".cloudflare/output/v1/workers/default";
const syncCooldownSeconds = 1;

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

function githubResponse(
  request: WorkerRequest,
  star: typeof githubStarredRepo
) {
  const { origin, pathname } = new URL(request.url);

  switch (origin + pathname) {
    case "https://api.github.com/user/starred": {
      return WorkerResponse.json([star]);
    }

    case "https://api.github.com/graphql": {
      const nodes = [{ id: star.repo.node_id, hasSponsorshipsEnabled: false }];

      return WorkerResponse.json({ data: { nodes } });
    }

    default: {
      return WorkerResponse.json(githubOAuthPayload(request.url));
    }
  }
}

function workerOptions(
  origin: string,
  star = githubStarredRepo
): MiniflareOptions {
  const { mainModule } = config.manifest;

  return {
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
            MANUAL_SYNC_COOLDOWN_SECONDS: {
              type: "json",
              value: syncCooldownSeconds,
            },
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
            handler: (request) => githubResponse(request, star),
          },
        },
      },
    ],
  };
}

const migrations = await readD1Migrations("./drizzle");
const migrationQueries = migrations.flatMap(({ queries }) => queries);

async function startWorker(
  origin: string,
  context: TestContext | typeof test = test,
  star?: typeof githubStarredRepo
) {
  const app = new Miniflare(workerOptions(origin, star));
  context.after(async () => {
    await app.dispose();
  });

  const db = await app.getD1Database("DB");
  await db.batch(migrationQueries.map((sql) => db.prepare(sql)));

  return app;
}

const worker = await startWorker(canonical);

async function assertLegacyResponse(
  response: WorkerResponse,
  status: 302 | 410
) {
  assert.equal(response.status, status);
  assert.equal(
    response.headers.get("location"),
    status === 302 ? `${canonical}/#` : null
  );
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(await response.text(), "");
}

void test("an old bookmark redirects to the new home without carrying URL or referrer data", async () => {
  const response = await worker.dispatchFetch(
    `${legacy}/?code=private&state=secret#token`,
    {
      redirect: "manual",
      headers: { referer: "https://example.org/?token=private" },
    }
  );

  await assertLegacyResponse(response, 302);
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

    await assertLegacyResponse(response, 410);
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

    await assertLegacyResponse(response, 410);
  });
}

void test("a trailing slash in the configured origin still retires the old API", async (t) => {
  const app = await startWorker(`${canonical}/`, t);

  const response = await app.dispatchFetch(`${legacy}/api/auth/get-session`, {
    redirect: "manual",
  });

  await assertLegacyResponse(response, 410);
});

void test("a HEAD request to the old home also redirects safely", async () => {
  const response = await worker.dispatchFetch(legacy, {
    method: "HEAD",
    redirect: "manual",
  });

  await assertLegacyResponse(response, 302);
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

  await assertLegacyResponse(response, 302);
});

function assertNoStore(response: WorkerResponse) {
  assert.match(
    response.headers.get("cache-control") ?? "",
    /(?:^|,)\s*no-store\s*(?:,|$)/iu
  );
}

async function assertSignedOut(app: Miniflare, cookie = "") {
  const session = await app.dispatchFetch(`${canonical}/api/auth/get-session`, {
    headers: { cookie },
    redirect: "manual",
  });

  assertNoStore(session);
  assert.equal(session.status, 200);
  assert.equal(await session.json(), null);
}

void test("robots.txt leaves the home and preview crawlable and excludes the API", async () => {
  const response = await worker.dispatchFetch(`${canonical}/robots.txt`, {
    redirect: "manual",
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/plain\b/u);

  const text = await response.text();

  const rules = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));

  assert.deepEqual(rules, ["User-agent: *", "Disallow: /api/"]);
});

// Auth and RPC reject alternate spellings after the router matches them.
for (const { prefix, authStatus, rpcStatus } of [
  { prefix: "/api", authStatus: 200, rpcStatus: 401 },
  { prefix: "/API", authStatus: 404, rpcStatus: 404 },
  { prefix: "/%61pi", authStatus: 404, rpcStatus: 404 },
]) {
  void test(`${prefix} responses prevent storage, discourage indexing and preserve session checks`, async (t) => {
    const app = await startWorker(canonical, t);
    const { cookie } = await signIn(app, canonical);

    async function assertApiNoIndex({
      path,
      status,
      cookie: session = "",
      body,
    }: {
      path: string;
      status: number;
      cookie?: string;
      body?: string;
    }) {
      const response = await app.dispatchFetch(canonical + path, {
        method: body ? "POST" : "GET",
        headers: { cookie: session, "content-type": "application/json" },
        body,
        redirect: "manual",
      });

      assert.equal(response.status, status, path);
      assertNoStore(response);
      assert.equal(response.headers.get("x-robots-tag"), "noindex", path);
      await response.body?.cancel();
    }

    const path = `${prefix}/library/export`;

    await Promise.all([
      assertApiNoIndex({
        path: `${prefix}/auth/get-session`,
        status: authStatus,
        cookie,
      }),
      assertApiNoIndex({
        path: `${prefix}/rpc/stars/list`,
        status: rpcStatus,
        body: "{}",
      }),
      assertApiNoIndex({ path, status: 401 }),
      assertApiNoIndex({ path, status: 200, cookie }),
    ]);
  });
}

for (const [path, status] of [
  ["/%/library/export", 400],
  ["/apix", 404],
]) {
  void test(`${path} keeps its error response without API indexing rules`, async () => {
    const response = await worker.dispatchFetch(canonical + path, {
      redirect: "manual",
    });

    assert.equal(response.status, status);
    assert.equal(response.headers.get("x-robots-tag"), null);
    await response.body?.cancel();
  });
}

async function pageHead(app: Miniflare, url: string, cookie = "") {
  const page = await app.dispatchFetch(url, {
    headers: { cookie },
    redirect: "manual",
  });

  assert.equal(page.status, 200);
  assertNoStore(page);
  assert.match(page.headers.get("content-type") ?? "", /^text\/html\b/u);
  assert.doesNotMatch(page.headers.get("x-robots-tag") ?? "", /noindex|none/iu);

  // Parse only the HTML sent by the Worker. JSDOM leaves scripts disabled.
  return new JSDOM(await page.text()).window.document.head;
}

function single(head: HTMLHeadElement, selector: string) {
  const matches = head.querySelectorAll(selector);
  assert.equal(matches.length, 1, `Expected one ${selector}`);

  return matches[0];
}

for (const { path, title, description } of [
  {
    path: "/",
    title: /Hoshino.*GitHub stars/u,
    description: /search.*tag.*combine filters/iu,
  },
  {
    path: "/privacy",
    title: /^Privacy policy · Hoshino$/u,
    description: /GitHub.*data/iu,
  },
]) {
  void test(`${path} has an indexable, self-hosted preview on the configured origin`, async (t) => {
    const app = await startWorker("https://stars.example.org/", t);

    const head = await pageHead(
      app,
      `https://alias.example.org${path}?ownerLogin=secret`
    );

    const url = `https://stars.example.org${path}`;
    assert.equal(
      single(head, 'link[rel="canonical"]').getAttribute("href"),
      url
    );
    assert.doesNotMatch(
      head.innerHTML,
      /TanStack Start Starter|alias\.example|fellipeutaka|secret/u
    );

    for (const directive of head.querySelectorAll(
      'meta[name="robots"], meta[name="googlebot"]'
    )) {
      assert.doesNotMatch(
        directive.getAttribute("content") ?? "",
        /noindex|none/iu
      );
    }

    const meta = (key: string) => {
      const attribute = key.startsWith("og:") ? "property" : "name";

      const value = single(head, `meta[${attribute}="${key}"]`).getAttribute(
        "content"
      );

      assert.ok(value, key);

      return value;
    };

    assert.match(single(head, "title").textContent, title);
    assert.match(meta("description"), description);
    assert.equal(meta("og:type"), "website");
    assert.equal(meta("og:url"), url);
    assert.equal(
      meta("og:image"),
      "https://stars.example.org/social-preview.png"
    );
    assert.equal(meta("og:image:width"), "1200");
    assert.equal(meta("og:image:height"), "630");
    assert.match(meta("og:image:alt"), /Hoshino.*GitHub stars/u);
    assert.equal(meta("twitter:card"), "summary_large_image");

    for (const platform of ["og", "twitter"]) {
      assert.equal(
        meta(`${platform}:title`),
        single(head, "title").textContent
      );
      assert.equal(meta(`${platform}:description`), meta("description"));
    }

    assert.equal(meta("twitter:image"), meta("og:image"));
    assert.equal(meta("twitter:image:alt"), meta("og:image:alt"));

    await fetchPreview(app, meta("og:image"));
  });
}

void test("self-hosted link previews stay public even with a session and private stars", async (t) => {
  const origin = "https://stars.example.org";

  const app = await startWorker(origin, t, {
    ...githubStarredRepo,
    repo: {
      ...githubStarredRepo.repo,
      private: true,
      name: "secret-project",
      full_name: "fellipeutaka/secret-project",
      html_url: "https://github.com/fellipeutaka/secret-project",
    },
  });

  const head = await pageHead(app, origin);
  const { cookie, rpc } = await signIn(app, origin);
  await rpc.stars.sync();

  const library = await rpc.stars.list({ isPrivate: true });
  assert.equal(library.total, 1);

  const signedIn = await pageHead(
    app,
    `${origin}/?ownerLogin=hidden-owner&isPrivate=true`,
    cookie
  );

  assert.equal(signedIn.innerHTML, head.innerHTML);
});

async function fetchPreview(app: Miniflare, url: string) {
  const response = await app.dispatchFetch(url, { redirect: "manual" });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.doesNotMatch(
    response.headers.get("x-robots-tag") ?? "",
    /noindex|none/iu
  );

  return Buffer.from(await response.arrayBuffer());
}

void test("anonymous crawlers can fetch the 1200 × 630 social preview directly", async () => {
  const png = await fetchPreview(worker, `${canonical}/social-preview.png`);
  assert.ok(png.length < 1_000_000, "GitHub requires an image under 1 MB");
  assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
  // The PNG IHDR chunk starts with the width and height in big-endian order.
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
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

  await assertSignedOut(worker);

  const rpc = await worker.dispatchFetch(`${canonical}/api/rpc/stars/list`, {
    method: "POST",
    body: "{}",
    headers: { "content-type": "application/json" },
    redirect: "manual",
  });

  assert.equal(rpc.status, 401);
});

void test("the canonical origin serves the privacy policy without a session", async () => {
  const page = await worker.dispatchFetch(`${canonical}/privacy`, {
    redirect: "manual",
  });

  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<title>Privacy policy · Hoshino<\/title>/u);
  assert.match(html, /mailto:fellipeutaka@gmail\.com/u);
});

void test("the web manifest opens Hoshino at home without any user data in the URL", async () => {
  const response = await worker.dispatchFetch(`${canonical}/manifest.json`, {
    redirect: "manual",
  });

  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^application\/(?:manifest\+)?json\b/u
  );
  assert.partialDeepStrictEqual(await response.json(), {
    name: "Hoshino",
    short_name: "Hoshino",
    description:
      "Search, filter, and organize your starred GitHub repositories.",
    id: "/",
    scope: "/",
    start_url: "/",
    display: "standalone",
    theme_color: "#171717",
    background_color: "#ffffff",
  });
});

void test("the web manifest offers standard and maskable Hoshino icons", async () => {
  const response = await worker.dispatchFetch(`${canonical}/manifest.json`);

  const descriptor = z.object({
    src: z.string(),
    sizes: z.string(),
    type: z.literal("image/png"),
    purpose: z.string().default("any"),
  });

  const { icons } = z
    .object({ icons: z.array(descriptor) })
    .parse(await response.json());

  assert.deepEqual(
    new Set(icons.map(({ src, sizes, purpose }) => [src, sizes, purpose])),
    new Set([
      ["/logo192.png", "192x192", "any"],
      ["/logo512.png", "512x512", "any"],
      ["/maskable-512.png", "512x512", "maskable"],
    ])
  );

  await Promise.all(
    icons.map(async (icon) => {
      const asset = await worker.dispatchFetch(canonical + icon.src, {
        redirect: "manual",
      });

      assert.equal(asset.status, 200);
      assert.equal(asset.headers.get("content-type"), icon.type);
      // PNG's IHDR chunk stores width and height as big-endian integers.
      const png = Buffer.from(await asset.arrayBuffer());
      assert.equal(
        `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`,
        icon.sizes
      );
    })
  );
});

void test("home supports display cutouts, keyboard resizing and pinch zoom", async () => {
  const page = await worker.dispatchFetch(canonical);
  const html = await page.text();
  const [head] = html.split("</head>");

  const viewport =
    /<meta\b(?=[^>]*\sname="viewport")[^>]*\scontent="(?<value>[^"]+)"/u.exec(
      head
    );

  const settings = viewport?.groups?.value ?? "";

  assert.match(settings, /width=device-width/u);
  assert.match(settings, /viewport-fit=cover/u);
  assert.match(settings, /interactive-widget=resizes-content/u);
  assert.doesNotMatch(settings, /user-scalable=no|maximum-scale/u);
});

void test("the server-rendered home head links the web manifest and matches its theme", async () => {
  const page = await worker.dispatchFetch(canonical, { redirect: "manual" });
  const html = await page.text();
  const [head] = html.split("</head>");

  assert.match(
    head,
    /<link\b(?=[^>]*\srel="manifest")[^>]*\shref="\/manifest\.json"/u
  );

  const response = await worker.dispatchFetch(`${canonical}/manifest.json`);

  const manifest = z
    .object({ theme_color: z.string() })
    .parse(await response.json());

  const theme =
    /<meta\b(?=[^>]*\sname="theme-color")[^>]*\scontent="(?<color>[^"]+)"/u.exec(
      head
    );

  assert.equal(theme?.groups?.color, manifest.theme_color);
});

async function githubCallback(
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

for (const origin of [legacy, "http://localhost:3000", canonical]) {
  void test(`GitHub OAuth stays on the configured origin ${origin}`, async (t) => {
    const app = await startWorker(origin, t);

    const home = await app.dispatchFetch(origin, { redirect: "manual" });

    assert.equal(home.status, 200);
    await home.text();

    const denied = await githubCallback(app, origin, {
      error: "access_denied",
    });

    assert.equal(denied.status, 302);
    assert.equal(
      denied.headers.get("location"),
      `${origin}/api/auth/error?error=access_denied`
    );
  });
}

async function signIn(app: Miniflare, origin: string) {
  const callback = await githubCallback(app, origin, {
    code: "synthetic-code",
  });

  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get("location"), "/");
  const cookie = cookies(callback);
  assert.ok(cookie);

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

      return new Response(await response.text(), {
        status: response.status,
        headers: Object.fromEntries(response.headers),
      });
    },
  });

  return { cookie, rpc: createORPCClient<typeof client>(link) };
}

void test("a returning GitHub user keeps their tagged library on the new host", async (t) => {
  const app = await startWorker(legacy, t);

  const { rpc: original } = await signIn(app, legacy);
  assert.deepEqual(await original.stars.sync(), { count: 1, partial: false });
  const cooldown = delay(syncCooldownSeconds * 1000);
  const tag = await original.tags.create({ name: "Rehearsal" });
  const githubRepoId = githubStarredRepo.repo.id;
  await original.tags.assign({ githubRepoId, tagId: tag.id });
  const library = await original.stars.list({});
  const taggedLibrary = { total: 1, items: [{ githubRepoId, tags: [tag] }] };
  assert.partialDeepStrictEqual(library, taggedLibrary);

  await app.setOptions(workerOptions(canonical));
  await assertSignedOut(app);
  const { cookie, rpc } = await signIn(app, canonical);
  assert.deepEqual(await rpc.stars.list({}), library);

  // The same account keeps its sync cooldown across hosts and sessions.
  await cooldown;
  assert.deepEqual(await rpc.stars.sync(), { count: 1, partial: false });

  const filters = {
    ownerLogin: "fellipeutaka",
    languages: ["TypeScript"],
    isPrivate: false,
    tagIds: [tag.id],
  };

  assert.partialDeepStrictEqual(await rpc.stars.list(filters), taggedLibrary);
  const other = await rpc.stars.list({ ...filters, languages: ["Go"] });
  assert.equal(other.total, 0);

  const logout = await app.dispatchFetch(`${canonical}/api/auth/sign-out`, {
    method: "POST",
    redirect: "manual",
    headers: { origin: canonical, cookie, "content-type": "application/json" },
    body: "{}",
  });

  assertNoStore(logout);
  assert.equal(logout.status, 200);
  await assertSignedOut(app, cookie);
  await assert.rejects(rpc.stars.list({}), { status: 401 });
});
