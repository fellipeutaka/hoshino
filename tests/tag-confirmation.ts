import assert from "node:assert/strict";
import { test } from "node:test";

import type { Request as WorkerRequest } from "miniflare";

import { requestRename } from "./fixtures/agent-confirmations.ts";
import { starred } from "./fixtures/agent-library.ts";
import { manage } from "./fixtures/agent-tags.ts";
import { signIn } from "./fixtures/app-session.ts";
import {
  githubResponse,
  startWorker,
  workerOptions,
} from "./fixtures/app-worker.ts";
import { assertFits, local, openBrowser } from "./fixtures/browser.ts";
import { approve, canonical, registerClient } from "./fixtures/mcp-client.ts";

void test("a phone and keyboard can sign in, review and approve a rename, then undo it", async (t) => {
  const longName = `acme/${"unbroken".repeat(10)}`;

  const stars = [
    starred(1, longName, { private: true, visibility: "private" }),
    ...Array.from({ length: 30 }, (_, index) =>
      starred(index + 2, `acme/repository-${index}`)
    ),
  ];

  const github = async (request: WorkerRequest) =>
    await githubResponse(request, stars);

  const options = { mcp: true, writes: true };
  const app = await startWorker(canonical, t, undefined, github, options);
  const { cookie, rpc } = await signIn(app, canonical);
  await rpc.stars.sync();
  const before = "Reading".repeat(7);
  const after = "Books".repeat(10);
  const tag = await rpc.tags.create({ name: before });

  for (const { repo } of stars) {
    // oxlint-disable-next-line no-await-in-loop
    await rpc.tags.assign({ githubRepoId: Number(repo.id), tagId: tag.id });
  }

  const client = await registerClient(
    app,
    "Agent-with-an-unbroken-name".repeat(4)
  );

  const { access_token: token } = await approve(app, client, cookie, manage);
  const { url } = await requestRename(app, token, tag.id, after);

  await app.setOptions(workerOptions(local, undefined, github, options));
  const page = await openBrowser(t, app);
  const problems: string[] = [];
  page.on("pageerror", ({ message }) => problems.push(message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });

  // The link survives signing in with GitHub.
  const link = `${local}${new URL(url).pathname}`;
  await page.goto(link);
  await page
    .getByRole("button", { name: "Sign in with GitHub" })
    .press("Enter");
  await page
    .getByRole("heading", { name: `Rename “${before}” to “${after}”?` })
    .waitFor();
  assert.equal(page.url(), link);
  await page.getByText("This tag is on 31 repositories").waitFor();
  await assertFits(page);

  // A keyboard can scroll the list and reaches both answers after it.
  const focused = page.locator(":focus");
  const list = page.getByRole("region", { name: "Repositories with this tag" });
  await list.focus();
  await page.keyboard.press("End");
  await page.waitForFunction(
    () => (document.activeElement?.scrollTop ?? 0) > 0
  );
  await page.keyboard.press("Tab");
  assert.equal(await focused.textContent(), "Approve rename");
  const box = await focused.boundingBox();
  assert.ok(box && box.height >= 44, "Expected a comfortable touch target");
  await page.keyboard.press("Tab");
  assert.equal(await focused.textContent(), "Decline");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");

  await page.getByText(/^Approved\. The tag was renamed/u).waitFor();
  assert.match((await focused.textContent()) ?? "", /^Approved\./u);
  await assertFits(page);

  // Opening the link again only shows the outcome.
  await page.reload();
  await page.getByText(/^Approved\./u).waitFor();
  assert.equal(await page.getByRole("button").count(), 0);

  await page.getByRole("link", { name: "Connected apps" }).press("Enter");
  await page
    .getByRole("heading", { name: `Renamed tag “${before}” to “${after}”` })
    .waitFor();
  await assertFits(page);
  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await page.getByText(`The tag is called “${before}” again.`).waitFor();
  assert.deepEqual(problems, []);
});
