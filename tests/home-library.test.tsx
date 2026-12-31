// @vitest-environment jsdom

import { createORPCClient, ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { createControlledPromise } from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "#/components/ui/toast.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { Route } from "#/routes/index.tsx";

import { renderRoute } from "./render-route.tsx";

type StarsClient = typeof import("#/lib/orpc.ts").client.stars;

type StarPage = Awaited<ReturnType<StarsClient["list"]>>;

type Facets = Awaited<ReturnType<StarsClient["facets"]>>;

type SyncResult = Awaited<ReturnType<StarsClient["sync"]>>;

const { createTag, facets, list, session, sync, tags } = vi.hoisted(() => {
  const getSession = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", getSession);

  return {
    createTag: vi.fn<() => Promise<{ id: string; name: string }>>(),
    facets: vi.fn<() => Promise<Facets>>(),
    list: vi.fn<() => Promise<StarPage>>(),
    session: getSession,
    sync: vi.fn<() => Promise<SyncResult>>(),
    tags: vi.fn<() => Promise<{ id: string; name: string }[]>>(),
  };
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- The Worker RPC transport imports cloudflare:workers, which is unavailable in jsdom.
vi.mock(import("#/lib/orpc.ts"), () => {
  const client = createORPCClient<typeof import("#/lib/orpc.ts").client>({
    async call(path) {
      switch (path.join("/")) {
        case "stars/list": {
          return await list();
        }

        case "stars/facets": {
          return await facets();
        }

        case "tags/create": {
          return await createTag();
        }

        case "tags/list": {
          return await tags();
        }

        case "stars/sync": {
          return await sync();
        }

        default: {
          throw new Error("Unexpected RPC request");
        }
      }
    },
  });

  return { client, orpc: createTanstackQueryUtils(client) };
});

function signedIn(name: string) {
  return Response.json({
    user: { id: name, name },
    session: { id: `${name}-session` },
  });
}

const neverSynced = {
  owners: [],
  languages: [],
  lastSyncStatus: "never",
  lastSyncedAt: null,
  lastCompleteSyncAt: null,
} satisfies Facets;

async function openLibrary() {
  session.mockResolvedValueOnce(signedIn("Ada"));
  list.mockResolvedValue({ items: [], total: 0, pageSize: 25 });
  sync.mockResolvedValue({ count: 0, partial: false });
  tags.mockResolvedValue([{ id: "1", name: "Ada only" }]);

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  renderRoute("/", Route, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        {children}
        <Toaster />
      </QueryClientProvider>
    ),
  });
  act(() => {
    authClient.$store.notify("$sessionSignal");
  });
  await screen.findByRole("button", { name: "Account menu (Ada)" });
  await screen.findByText("No starred repositories yet");

  // jsdom has no scrolling implementation.
  Object.defineProperty(screen.getByText("0 repositories"), "scrollIntoView", {
    value: vi.fn<() => void>(),
  });

  return screen.getByRole<HTMLInputElement>("searchbox", { name: "Search" });
}

function submitSearch(search: HTMLInputElement) {
  if (!search.form) {
    throw new Error("Search needs a keyboard submit action");
  }

  fireEvent.submit(search.form);
}

async function signOutFromMenu(name: string) {
  fireEvent.click(
    screen.getByRole("button", { name: `Account menu (${name})` })
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
}

async function openManageTags() {
  fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
  await screen.findByRole("dialog", { name: "Manage tags" });
}

async function startSync() {
  const result = createControlledPromise<SyncResult>();
  sync.mockReturnValueOnce(result);
  fireEvent.click(screen.getByRole("button", { name: "Sync stars" }));

  await screen.findByRole("button", { name: "Syncing…" });

  return { result };
}

function expectPrivateLibraryHidden() {
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(
    screen.queryByRole("button", {
      name: /Account menu|Sync stars|Syncing…|Delete account/u,
    })
  ).toBeNull();
}

function expectNoSignedOutHome() {
  expect(
    screen.queryByRole("heading", { name: "Find the project you starred" })
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Sign in with GitHub" })
  ).toBeNull();
}

describe("home library", () => {
  beforeEach(() => {
    facets.mockResolvedValue(neverSynced);
  });

  afterEach(() => {
    cleanup();
    onlineManager.setOnline(true);
    createTag.mockReset();
    facets.mockReset();
    list.mockReset();
    session.mockReset();
    sync.mockReset();
    tags.mockReset();
  });

  it("replaces a filtered demo with only the signed-in account's repositories and tags", async () => {
    session.mockResolvedValueOnce(Response.json(null));
    const client = new QueryClient();
    renderRoute("/", Route, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Try the demo" })
    );
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "deno" },
    });

    await screen.findByRole("link", { name: "denoland/deno" });

    session.mockResolvedValueOnce(Response.json({ redirect: false }));
    fireEvent.click(
      screen.getByRole("button", { name: "Sign in with GitHub" })
    );
    await waitFor(() => {
      const input = session.mock.calls.at(-1)?.[0];

      expect(
        input instanceof Request ? input.url : input?.toString()
      ).toContain("/api/auth/sign-in/social");
    });

    const personal = { id: "1", name: "Ada only" };
    tags.mockResolvedValue([personal]);
    list.mockResolvedValue({
      items: [
        {
          id: "1",
          userId: "Ada",
          githubRepoId: 1,
          fullName: "ada/private",
          ownerLogin: "ada",
          name: "private",
          description: null,
          htmlUrl: "https://github.com/ada/private",
          isStarred: true,
          isPrivate: true,
          visibility: "private",
          isArchived: false,
          isFork: false,
          isTemplate: null,
          isMirror: null,
          isSponsorable: null,
          language: null,
          stargazersCount: 1,
          githubCreatedAt: null,
          starredAt: new Date(0),
          syncedAt: new Date(0),
          tags: [personal],
        },
      ],
      total: 1,
      pageSize: 25,
    });

    const check = createControlledPromise<Response>();
    session.mockReturnValueOnce(check);
    fireEvent(document, new Event("visibilitychange"));

    // Let React finish the session refresh before querying the new library.
    await act(async () => {
      check.resolve(signedIn("Ada"));
      await check;
    });

    const ownRepo = await screen.findByRole("link", { name: "ada/private" });
    const library = screen.getByRole("list", { name: "Starred repositories" });
    await screen.findByText("Ada only");

    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("");
    expect(screen.queryByText("Try next")).toBeNull();
    expect(within(library).getAllByRole("link")).toStrictEqual([ownRepo]);
    expect(sync).not.toHaveBeenCalled();
  });

  it("shows when a complete sync found no stars", async () => {
    await openLibrary();
    await screen.findAllByText("No sync recorded yet");

    const { result } = await startSync();
    const syncedAt = new Date("2026-08-20T12:00:00Z");
    facets.mockResolvedValue({
      ...neverSynced,
      lastSyncStatus: "complete",
      lastSyncedAt: syncedAt,
      lastCompleteSyncAt: syncedAt,
    });
    result.resolve({ count: 0, partial: false });

    const [status] = await screen.findAllByText(/^Last synced/u);

    expect(status?.textContent).toBe("Last synced Aug 20, 2026, 12:00 PM UTC");
    expect(screen.queryByText("No sync recorded yet")).toBeNull();
    expect(screen.queryByText(/complete sync/u)).toBeNull();
    expect(screen.getByText("No starred repositories yet")).toBeTruthy();
  });

  it.each([
    {
      lastCompleteSyncAt: new Date("2026-08-19T09:30:00Z"),
      complete: "Last complete sync Aug 19, 2026, 9:30 AM UTC",
    },
    { lastCompleteSyncAt: null, complete: "No complete sync recorded" },
  ])(
    "labels a partial sync and reports: $complete",
    async ({ lastCompleteSyncAt, complete }) => {
      facets.mockResolvedValue({
        ...neverSynced,
        lastSyncStatus: "partial",
        lastSyncedAt: new Date("2026-08-20T12:00:00Z"),
        lastCompleteSyncAt,
      });
      await openLibrary();

      const [status] = await screen.findAllByText(/^Last synced/u);

      expect(status?.textContent).toBe(
        "Last synced Aug 20, 2026, 12:00 PM UTC (partial)"
      );
      expect(screen.getAllByText(/complete sync/u)[0]?.textContent).toBe(
        complete
      );
    }
  );

  it("suggests a manual sync for unknown visibility only while a visibility filter is active", async () => {
    await openLibrary();
    const hint = /unknown visibility.*Sync stars/iu;
    fireEvent.click(screen.getByRole("button", { name: /^Attributes/u }));
    const internal = screen.getByRole("radiogroup", { name: "Internal" });

    expect(screen.queryByText(hint)).toBeNull();

    fireEvent.click(within(internal).getByRole("radio", { name: "Exclude" }));

    await expect(screen.findByText(hint)).resolves.toBeDefined();

    fireEvent.click(within(internal).getByRole("radio", { name: "Any" }));

    await waitFor(() => {
      expect(screen.queryByText(hint)).toBeNull();
    });

    expect(sync).not.toHaveBeenCalled();
  });

  it("keeps search focused while typing and moves to the results on keyboard submission", async () => {
    const search = await openLibrary();
    search.focus();
    fireEvent.change(search, { target: { value: "docs" } });
    await screen.findByText("No matching repositories");

    expect(document.activeElement).toBe(search);

    submitSearch(search);

    expect(document.activeElement).toBe(screen.getByText("0 repositories"));
    expect(search.value).toBe("docs");
    expect(sync).not.toHaveBeenCalled();
  });

  it("focuses a visible status on quick search submission and keeps it focused on failure", async () => {
    const search = await openLibrary();
    const results = createControlledPromise<never>();
    list.mockReturnValueOnce(results);
    search.focus();
    fireEvent.change(search, { target: { value: "docs" } });

    submitSearch(search);

    expect(document.activeElement?.textContent).toBe("Loading repositories…");

    results.reject(new Error("Connection lost"));

    const failure = await screen.findByText(
      "We could not load your repositories."
    );

    expect(document.activeElement).toBe(failure);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("focuses the loading status instead of the old range during a page jump", async () => {
    const search = await openLibrary();
    const next = createControlledPromise<StarPage>();

    list
      .mockResolvedValueOnce({ items: [], total: 26, pageSize: 25 })
      .mockReturnValueOnce(next);
    fireEvent.change(search, { target: { value: "docs" } });

    const range = await screen.findByText("1–25 of 26 repositories");
    let focusedText = "";

    range.addEventListener("focus", () => {
      focusedText = range.textContent;
    });

    const page = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: "Go to page",
    });

    page.focus();
    fireEvent.change(page, { target: { value: "2" } });
    page.blur();
    fireEvent.click(screen.getByRole("button", { name: "Go" }));

    expect(focusedText).toBe("Loading repositories…");

    next.resolve({ items: [], total: 26, pageSize: 25 });

    const updated = await screen.findByText("26–26 of 26 repositories");

    expect(document.activeElement).toBe(updated);
    expect(search.value).toBe("docs");
  });

  it("keeps a manual sync in progress on return and refreshes the same library when it finishes", async () => {
    await openLibrary();

    const { result } = await startSync();

    session.mockResolvedValueOnce(signedIn("Ada"));
    fireEvent(document, new Event("visibilitychange"));
    await screen.findByRole("button", { name: "Account menu (Ada)" });

    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Syncing…" })
        .disabled
    ).toBeTruthy();

    tags.mockResolvedValue([{ id: "2", name: "Updated elsewhere" }]);
    result.resolve({ count: 42, partial: false });
    await screen.findByText("42 starred repos are now up to date.");
    await openManageTags();
    await screen.findByText("Updated elsewhere");

    expect(sync).toHaveBeenCalledOnce();
  });

  it("waits for the same account before showing a sync completed while suspended", async () => {
    await openLibrary();

    const { result } = await startSync();

    fireEvent(window, new PageTransitionEvent("pagehide", { persisted: true }));
    await act(async () => {
      result.resolve({ count: 21, partial: true });
      await result;
    });

    expect(screen.queryByText(/21 starred repos/u)).toBeNull();

    expectPrivateLibraryHidden();

    session.mockResolvedValueOnce(signedIn("Ada"));
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));

    await screen.findByText(/21 starred repos.*Some repository attributes/u);

    expect(sync).toHaveBeenCalledOnce();
  });

  it("discards sync warnings when another account returns to the library", async () => {
    await openLibrary();

    const { result } = await startSync();
    const check = createControlledPromise<Response>();
    session.mockReturnValueOnce(check);
    fireEvent(document, new Event("visibilitychange"));

    await act(async () => {
      result.resolve({ count: 21, partial: true });
      await result;
    });
    expectPrivateLibraryHidden();

    check.resolve(signedIn("Bob"));
    await screen.findByRole("button", { name: "Account menu (Bob)" });
    await screen.findByText("No starred repositories yet");

    expect(screen.queryByText(/21 starred repos/u)).toBeNull();
    expect(screen.queryByText("Sync completed with warnings.")).toBeNull();
    expect(screen.getByRole("button", { name: "Sync stars" })).toBeTruthy();
  });

  it("keeps GitHub's later deadline through session recovery for the same user only", async () => {
    await openLibrary();
    sync
      .mockRejectedValueOnce(
        new ORPCError("GITHUB_RATE_LIMITED", {
          defined: true,
          status: 429,
          data: { retryAt: "2099-01-02T15:09:00Z" },
        })
      )
      .mockRejectedValueOnce(
        new ORPCError("SYNC_COOLDOWN", {
          defined: true,
          status: 429,
          data: { retryAt: "2099-01-02T15:04:30Z" },
        })
      );
    fireEvent.click(screen.getByRole("button", { name: "Sync stars" }));

    const guidance = await screen.findByText(/Try syncing again after/u);
    const deadline = guidance.textContent;

    session.mockRejectedValueOnce(new Error("Connection lost"));
    fireEvent(document, new Event("visibilitychange"));

    const retry = await screen.findByRole("button", {
      name: "Retry session check",
    });

    expect(screen.queryByText(/Try syncing again after/u)).toBeNull();

    session.mockResolvedValueOnce(signedIn("Ada"));
    fireEvent.click(retry);
    fireEvent.click(await screen.findByRole("button", { name: "Sync stars" }));
    await screen.findByText("Hoshino limits how often you can sync.");

    expect(screen.getByText(/Try syncing again after/u).textContent).toBe(
      deadline
    );

    session.mockResolvedValueOnce(signedIn("Bob"));
    fireEvent(document, new Event("visibilitychange"));
    await screen.findByRole("button", { name: "Account menu (Bob)" });

    expect(screen.queryByText(/Try syncing again after/u)).toBeNull();
  });

  it("fails an offline tag edit immediately without replaying it as the next user", async () => {
    await openLibrary();
    await openManageTags();
    createTag.mockRejectedValue(new Error("Connection lost"));
    onlineManager.setOnline(false);
    fireEvent.change(screen.getByLabelText("New tag"), {
      target: { value: "Private" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    await screen.findByText("Tag action failed.");

    expect(createTag).toHaveBeenCalledOnce();

    const check = createControlledPromise<Response>();
    session.mockReturnValueOnce(check);
    fireEvent(document, new Event("visibilitychange"));
    onlineManager.setOnline(true);
    check.resolve(signedIn("Bob"));
    await screen.findByRole("button", { name: "Account menu (Bob)" });

    expect(createTag).toHaveBeenCalledOnce();
    expect(screen.queryByDisplayValue("Private")).toBeNull();
    expect(screen.queryByText("Tag action failed.")).toBeNull();
  });

  it("resumes the same search without syncing and removes the sync result on sign-out", async () => {
    const search = await openLibrary();
    fireEvent.change(search, { target: { value: "docs" } });
    session.mockResolvedValueOnce(signedIn("Ada"));
    fireEvent(document, new Event("visibilitychange"));
    const restored = await screen.findByRole<HTMLInputElement>("searchbox");

    expect(restored.value).toBe("docs");
    expect(sync).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sync stars" }));
    await screen.findByText("0 starred repos are now up to date.");

    session
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json(null));
    await signOutFromMenu("Ada");
    await screen.findByRole("button", { name: "Sign in with GitHub" });

    await waitFor(() => {
      expect(
        screen.queryByText("0 starred repos are now up to date.")
      ).toBeNull();
    });
  });

  it("removes the library after sign-out even when the next session check fails", async () => {
    const search = await openLibrary();
    fireEvent.change(search, { target: { value: "private" } });
    session
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockRejectedValue(new Error("Connection lost"));

    await signOutFromMenu("Ada");

    await screen.findByRole("button", { name: "Sign in with GitHub" });

    expectPrivateLibraryHidden();

    expect(screen.queryByDisplayValue("private")).toBeNull();
  });

  it("hides a restored library until the session is checked and resets private filters on account switch", async () => {
    const search = await openLibrary();
    fireEvent.change(search, { target: { value: "private" } });
    const bobTags = createControlledPromise<{ id: string; name: string }[]>();
    tags.mockReturnValue(bobTags);
    const check = createControlledPromise<Response>();
    session.mockReturnValue(check);

    fireEvent(window, new PageTransitionEvent("pagehide", { persisted: true }));
    expectNoSignedOutHome();
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));

    expectPrivateLibraryHidden();
    expectNoSignedOutHome();

    check.resolve(signedIn("Bob"));
    await screen.findByRole("button", { name: "Account menu (Bob)" });

    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("");
    expect(screen.queryByText("Ada only")).toBeNull();

    bobTags.resolve([{ id: "2", name: "Bob only" }]);
    await openManageTags();
    await screen.findByText("Bob only");

    expect(sync).not.toHaveBeenCalled();
  });

  it("keeps an unverified library private after a failed return and lets the user retry", async () => {
    await openLibrary();
    session.mockRejectedValue(new Error("Connection lost"));
    fireEvent(document, new Event("visibilitychange"));

    await screen.findByRole("alert");

    expectPrivateLibraryHidden();
    expectNoSignedOutHome();

    const check = createControlledPromise<Response>();
    session.mockReturnValueOnce(check);
    fireEvent.click(
      screen.getByRole("button", { name: "Retry session check" })
    );

    await screen.findByText("Checking your session…");
    expectPrivateLibraryHidden();
    expectNoSignedOutHome();

    check.resolve(Response.json(null));
    await screen.findByRole("button", { name: "Sign in with GitHub" });

    expect(
      screen.getByRole("heading", { name: "Find the project you starred" })
    ).toBeTruthy();

    expectPrivateLibraryHidden();

    expect(sync).not.toHaveBeenCalled();
  });
});
