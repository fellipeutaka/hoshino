import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";

import { chromium } from "playwright-core";
import type { Page, Request } from "playwright-core";
import { z } from "zod";

import { requestRename } from "./fixtures/agent-confirmations.ts";
import { createTag, manage } from "./fixtures/agent-tags.ts";
import { startWorker, workerOptions } from "./fixtures/app-worker.ts";
import {
  approve,
  authorize,
  connect,
  registerClient,
  signInBrowser,
} from "./fixtures/mcp-client.ts";

const canonical = "https://hoshino.fellipeutaka.com";
const script = "https://static.cloudflareinsights.com/beacon.min.js";
const rum = "https://cloudflareinsights.com/cdn-cgi/rum";
const beacon = process.env.HOSHINO_TEST_BEACON;

const browser = await chromium.launch({
  args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
});

test.after(async () => {
  await browser.close();
});

function isAppRequest(request: Request, origin: string) {
  const url = new URL(request.url());

  return url.origin === origin && !url.pathname.startsWith("/cdn-cgi/");
}

async function visit(t: TestContext, origin = canonical, mcp = false) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  t.after(async () => {
    // Finish intercepted Worker fetches before the test disposes Miniflare.
    await context.unrouteAll({ behavior: "wait" });
    await context.close();
  });

  const app = await startWorker(origin, t, undefined, undefined, {
    mcp,
    writes: mcp,
  });

  page.setDefaultTimeout(10_000);
  const analytics: Request[] = [];
  page.on("request", (request) => {
    if (
      !isAppRequest(request, origin) &&
      !request.url().startsWith("https://github.com/login/oauth/authorize?")
    ) {
      analytics.push(request);
    }
  });

  await context.route("**/*", async (route) => {
    const request = route.request();

    if (isAppRequest(request, origin)) {
      const response = await app.dispatchFetch(request.url(), {
        method: request.method(),
        headers: await request.allHeaders(),
        body: request.postDataBuffer(),
        redirect: "manual",
      });

      const headers = Object.fromEntries(response.headers);

      if (headers["set-cookie"]) {
        headers["set-cookie"] = response.headers.getSetCookie().join("\n");
      }

      await route.fulfill({
        // Playwright bypasses request routing on HTTP redirect chains.
        status: response.status === 302 ? 200 : response.status,
        headers:
          response.status === 302
            ? {
                ...headers,
                "content-type": "text/html",
                refresh: `0;url=${headers.location}`,
              }
            : headers,
        body: Buffer.from(await response.arrayBuffer()),
      });

      return;
    }

    if (request.url() === script && beacon) {
      await route.fulfill({
        path: beacon,
        contentType: "text/javascript",
        headers: { "access-control-allow-origin": "*" },
      });

      return;
    }

    await route.fulfill({
      status: 204,
      headers: { "access-control-allow-origin": canonical },
    });
  });

  return { app, page, analytics };
}

async function waitForSignedOut(page: Page) {
  await page.getByRole("button", { name: "Sign in with GitHub" }).waitFor();
  await page.waitForLoadState("networkidle");
}

async function visitPolicyAndReturn(page: Page) {
  const landing = await page.evaluate(() => performance.timeOrigin);
  await page.getByRole("link", { name: "Privacy policy" }).click();
  await page.getByRole("link", { name: "Back to Hoshino" }).click();
  await waitForSignedOut(page);
  assert.equal(await page.evaluate(() => performance.timeOrigin), landing);
}

void test(
  "a build without explicit activation stays silent on the canonical host",
  { skip: Boolean(beacon) },
  async (t) => {
    const { page, analytics } = await visit(t);
    await page.goto(canonical);
    await waitForSignedOut(page);
    await visitPolicyAndReturn(page);
    assert.deepEqual(
      analytics.map((r) => r.url()),
      []
    );
  }
);

void test(
  "a signed-out landing sends one public load with timing data",
  { skip: !beacon },
  async (t) => {
    const { page, analytics } = await visit(t);
    await page.goto(canonical, { referer: "https://github.com/" });
    await waitForSignedOut(page);
    assert.deepEqual(
      analytics.map((r) => r.url()),
      [script, rum]
    );

    const headers = await Promise.all(
      analytics.map(async (request) => await request.allHeaders())
    );

    for (const { referer, cookie } of headers) {
      assert.equal(referer, `${canonical}/`);
      assert.equal(cookie, undefined);
    }

    assert.partialDeepStrictEqual(analytics[1].postDataJSON(), {
      location: `${canonical}/`,
      eventType: 1,
      referrer: "https://github.com/",
      siteToken: "0123456789abcdef0123456789abcdef",
      timingsV2: {},
    });
  }
);

void test(
  "opening the policy before the script arrives never reports a policy load",
  { skip: !beacon },
  async (t) => {
    const { page, analytics } = await visit(t);
    const back = page.getByRole("link", { name: "Back to Hoshino" });
    await page.route(script, async (route) => {
      await back.waitFor();
      await route.fallback();
    });
    await Promise.all([
      page.waitForRequest(script),
      page.goto(canonical, { waitUntil: "domcontentloaded" }),
    ]);
    await page.getByRole("link", { name: "Privacy policy" }).press("Enter");
    await back.waitFor();
    await page.waitForLoadState("networkidle");
    assert.deepEqual(
      analytics.map((request) => request.url()),
      [script]
    );
  }
);

for (const failure of ["failed", "blockedbyclient"] as const) {
  void test(
    `public navigation stays in the same document on script error (${failure})`,
    { skip: !beacon },
    async (t) => {
      const { page, analytics } = await visit(t);
      await page.route(script, async (route) => {
        await route.abort(failure);
      });
      await page.goto(canonical);
      await waitForSignedOut(page);
      await visitPolicyAndReturn(page);
      assert.deepEqual(
        analytics.map((request) => request.url()),
        [script]
      );
    }
  );
}

void test(
  "public navigation and hiding the page report one load and its vitals",
  { skip: !beacon },
  async (t) => {
    const { page, analytics } = await visit(t);
    await page.goto(canonical);
    await waitForSignedOut(page);
    await visitPolicyAndReturn(page);
    await Promise.all([
      page.waitForRequest(rum),
      page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden" });
        document.dispatchEvent(
          new Event("visibilitychange", { bubbles: true })
        );
      }),
    ]);
    assert.deepEqual(
      analytics.map((r) => r.url()),
      [script, rum, rum]
    );

    const load = z
      .object({ pageloadId: z.uuid() })
      .parse(analytics[1].postDataJSON());

    assert.partialDeepStrictEqual(analytics[2].postDataJSON(), {
      pageloadId: load.pageloadId,
      location: `${canonical}/`,
      eventType: 3,
      fcp: { path: "/" },
    });
  }
);

for (const [name, url, referer] of [
  ["OAuth parameters", `${canonical}/?code=private&state=secret`],
  ["a fragment", `${canonical}/#alice/private-repo`],
  [
    "an OAuth referrer",
    canonical,
    `${canonical}/api/auth/callback/github?code=private&state=secret`,
  ],
  ["a private host", canonical, "https://alice.private.example/"],
  ["local development", "http://localhost:3000"],
  ["a preview", "https://preview.example.com"],
  ["a policy landing", `${canonical}/privacy`],
]) {
  void test(`no analytics after ${name}`, async (t) => {
    const { page, analytics } = await visit(t, new URL(url).origin);
    await page.goto(url, { referer });

    if (url.endsWith("/privacy")) {
      await page.getByRole("link", { name: "Back to Hoshino" }).click();
    }

    await waitForSignedOut(page);
    assert.deepEqual(
      analytics.map((r) => r.url()),
      []
    );
  });
}

async function signIn(page: Page) {
  await page.route(
    "https://github.com/login/oauth/authorize?**",
    async (route) => {
      const query = new URL(route.request().url()).searchParams;
      const callback = new URL(query.get("redirect_uri") ?? "");
      callback.searchParams.set("code", "synthetic-private-code");
      callback.searchParams.set("state", query.get("state") ?? "");
      await route.fulfill({
        contentType: "text/html",
        headers: { refresh: `0;url=${callback.href}` },
      });
    }
  );
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  await page.getByRole("button", { name: "Sign out (alice)" }).waitFor();
}

for (const mode of ["allowed", "blocked"]) {
  void test(
    `OAuth return, library activity and sign-out stay private with the beacon ${mode}`,
    { skip: !beacon },
    async (t) => {
      const { page, analytics } = await visit(t);

      if (mode === "blocked") {
        await page.route(script, async (route) => {
          await route.abort("blockedbyclient");
        });
      }

      await page.goto(canonical);
      await waitForSignedOut(page);
      await signIn(page);
      const publicRequests = analytics.length;
      assert.equal(analytics[0].url(), script);
      assert.equal(analytics.filter((r) => r.url() === script).length, 1);

      if (mode === "blocked") {
        assert.equal(publicRequests, 1);
      }

      await page.getByLabel("New tag").fill("private-label");
      await page.getByRole("button", { name: "Add tag", exact: true }).click();
      await page
        .getByRole("button", { name: "Delete private-label" })
        .waitFor();
      await page
        .getByPlaceholder("Search starred repositories…")
        .fill("alice/private-repo");
      await page.getByRole("link", { name: "Privacy policy" }).click();
      await page.getByRole("link", { name: "Back to Hoshino" }).click();
      await page.goto(canonical);
      await page.getByRole("button", { name: "Sign out (alice)" }).click();
      await waitForSignedOut(page);
      assert.equal(analytics.length, publicRequests);

      const requests = await Promise.all(
        analytics.map(async (request) => [
          request.url(),
          await request.allHeaders(),
          request.postData(),
        ])
      );

      assert.doesNotMatch(
        JSON.stringify(requests),
        /alice|private|session_token|callback|code=|state=|oauth/iu
      );
    }
  );
}

void test(
  "a session opened in another tab gets a fresh document before showing the library",
  { skip: !beacon },
  async (t) => {
    const { page, analytics } = await visit(t);
    await page.goto(canonical);
    await waitForSignedOut(page);
    const landing = await page.evaluate(() => performance.timeOrigin);
    const other = await page.context().newPage();
    await other.goto(`${canonical}/?other-tab`);
    await signIn(other);
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });
    await page
      .getByPlaceholder("Search starred repositories…")
      .fill("alice/private-repo");
    assert.notEqual(await page.evaluate(() => performance.timeOrigin), landing);
    await page.waitForLoadState("networkidle");
    assert.equal(analytics.filter((r) => r.url() === script).length, 1);
  }
);

void test("agent approval and connection details stay out of analytics", async (t) => {
  const { app, page, analytics } = await visit(t, canonical, true);
  const cookie = await signInBrowser(app);
  await connect(app, cookie, "Private laptop");
  const client = await registerClient(app, "Private desktop");
  const approval = await authorize(app, client, cookie);
  const writer = await registerClient(app, "Private organizer");
  const { access_token: token } = await approve(app, writer, cookie, manage);
  const { tag } = await createTag(app, token, "Sensitive label");
  const pending = await requestRename(app, token, tag.id, "Personal label");
  await page.context().addCookies(
    cookie.split("; ").map((pair) => {
      const [name, ...value] = pair.split("=");

      return { name, value: value.join("="), url: canonical };
    })
  );

  await page.goto(approval.page.href);
  await page.getByText("Private desktop").waitFor();
  await page.getByRole("link", { name: "Connected apps" }).press("Enter");
  await page.getByRole("heading", { name: "Private laptop" }).waitFor();
  await page.goto(pending.url);
  await page.getByRole("button", { name: "Approve rename" }).press("Enter");
  await page.getByText(/^Approved\./u).waitFor();
  await page.waitForLoadState("networkidle");
  await app.setOptions(workerOptions(canonical));
  await page.goto(`${canonical}/settings/connections`);

  const change = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: /Renamed tag.*Personal label/u }),
  });

  await change.getByRole("button", { name: "Undo" }).press("Enter");
  await change.getByText(/Undone.*Sensitive label/u).waitFor();
  await page.getByRole("link", { name: "Privacy policy" }).press("Enter");
  await page.waitForURL(`${canonical}/privacy`);
  await page.waitForLoadState("networkidle");
  assert.deepEqual(
    analytics.map((request) => request.url()),
    []
  );
});
