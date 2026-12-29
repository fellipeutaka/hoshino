import assert from "node:assert/strict";
import type { TestContext } from "node:test";

import type { Miniflare } from "miniflare";
import { chromium } from "playwright-core";
import type { Page } from "playwright-core";

import { stopBeforeWorker } from "./app-worker.ts";
import { firstGithub, githubCode } from "./github-oauth.ts";

// Nothing listens here. The browser only ever talks to the Worker below.
export const local = "http://localhost:43117";

/** A document that continues at another URL. */
const continueAt = (url: string) =>
  `<!doctype html><script>location.replace(${JSON.stringify(url)})</script>`;

/**
 * Open a phone whose every request goes to the built Worker. GitHub's sign-in
 * page is simulated and signs in the first account. Everything else is blocked.
 */
export async function openBrowser(
  t: TestContext,
  app: Miniflare,
  cookie?: string
) {
  const browser = await chromium.launch({
    args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
  });

  t.after(async () => {
    await browser.close();
  });

  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block",
    viewport: { width: 360, height: 740 },
  });

  // A page can still be loading something when its test ends.
  stopBeforeWorker(app, async () => {
    await context.unrouteAll({ behavior: "wait" });
  });

  if (cookie) {
    await context.addCookies(
      cookie.split("; ").map((pair) => {
        const [name, ...value] = pair.split("=");

        return { name, value: value.join("="), url: local };
      })
    );
  }

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.href.startsWith("https://github.com/login/oauth/authorize?")) {
      const callback = new URL(url.searchParams.get("redirect_uri") ?? "");
      callback.searchParams.set("code", githubCode(firstGithub));
      callback.searchParams.set("state", url.searchParams.get("state") ?? "");
      await route.fulfill({
        contentType: "text/html",
        body: continueAt(callback.href),
      });

      return;
    }

    if (url.origin !== local) {
      await route.abort();

      return;
    }

    const response = await app.dispatchFetch(request.url(), {
      method: request.method(),
      headers: await request.allHeaders(),
      body: request.postDataBuffer(),
      redirect: "manual",
    });

    const headers = {
      ...Object.fromEntries(response.headers),
      // Playwright takes one cookie per line.
      "set-cookie": response.headers.getSetCookie().join("\n"),
    };

    const target = response.headers.get("location");

    // Routes do not see where a redirect leads, so navigate there instead.
    await (target && request.isNavigationRequest()
      ? route.fulfill({
          headers: { ...headers, "content-type": "text/html", location: "" },
          body: continueAt(new URL(target, local).href),
        })
      : route.fulfill({
          status: response.status,
          headers,
          body: Buffer.from(await response.arrayBuffer()),
        }));
  });

  const page = await context.newPage();
  page.setDefaultTimeout(10_000);

  return page;
}

export async function assertFits(page: Page) {
  const { content, viewport } = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));

  assert.ok(content <= viewport, `${content}px is wider than ${viewport}px`);
}
