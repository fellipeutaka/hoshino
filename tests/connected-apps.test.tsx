// @vitest-environment jsdom

import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { StandardRPCJsonSerializer } from "@orpc/client/standard";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createControlledPromise } from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ConnectedApps } from "#/features/connections/components/connected-apps.tsx";
import { authClient } from "#/lib/auth-client.ts";
import type { client } from "#/lib/orpc.ts";
import { Route as HomeRoute } from "#/routes/index.tsx";

import { cleanSessionStore } from "./fixtures/clean-session.ts";
import { renderRoute } from "./render-route.tsx";

type Connection = Awaited<ReturnType<typeof client.connections.list>>[number];

type Activity = Awaited<ReturnType<typeof client.connections.activity>>;

type Change = Activity["changes"][number];

type Undo = Awaited<ReturnType<typeof client.connections.undo>>;

interface Reply {
  body: object | null;
  status?: number;
}

// Better Auth captures fetch when creating the client.
const { calls, answer } = vi.hoisted(() => {
  const mocks = {
    calls: vi.fn<(path: string, body: string) => void>(),
    answer: vi.fn<(path: string, body: string) => Promise<Reply>>(),
  };

  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const path = new URL(url, "http://localhost").pathname;

      const content =
        input instanceof Request
          ? await input.text()
          : await new Response(options?.body).text();

      mocks.calls(path, content);
      const reply = await mocks.answer(path, content);

      return Response.json(reply.body, { status: reply.status });
    }
  );

  return mocks;
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- Use the browser transport in jsdom without importing cloudflare:workers.
vi.mock(import("#/lib/orpc.ts"), () => {
  const orpcClient = createORPCClient<typeof client>(
    new RPCLink({ url: "http://localhost/api/rpc", fetch: globalThis.fetch })
  );

  return { client: orpcClient, orpc: createTanstackQueryUtils(orpcClient) };
});

const endpoint = "https://hoshino.example.org/mcp";
const listPath = "/api/rpc/connections/list";
const revokePath = "/api/rpc/connections/revoke";
const activityPath = "/api/rpc/connections/activity";
const undoPath = "/api/rpc/connections/undo";

const ada = { id: "ada", name: "Ada", email: "ada@example.com" };
const work = { id: "ada-work", name: "Ada Work", email: "ada@work.example" };

const codex: Connection = {
  id: "codex-1",
  clientName: "Codex",
  permissions: ["stars:read", "tags:read"],
  connectedAt: new Date("2026-12-20T09:30:05.123Z"),
  paused: [],
  lastUsedAt: new Date("2026-12-28T17:05:00Z"),
};

const claude: Connection = {
  id: "claude-1",
  clientName: "Claude Code",
  permissions: ["stars:read"],
  connectedAt: new Date("2026-12-10T12:00:00Z"),
  paused: [],
  lastUsedAt: null,
};

const reading: Change = {
  id: "change-1",
  clientName: "Codex",
  connectedAt: new Date("2026-12-20T09:30:05.123Z"),
  operation: "create_tag",
  changedAt: new Date("2026-12-28T17:05:00Z"),
  undoneAt: null,
  reversed: 0,
  skipped: 0,
  repositories: { count: 0, example: null },
  tags: [{ id: "tag-1", name: "Reading" }],
  createdTags: ["Reading"],
  keptTags: [],
};

const renamed: Change = {
  ...reading,
  id: "change-3",
  operation: "rename_tag",
  tags: [{ id: "tag-1", name: "Books", previousName: "Reading" }],
};

const deleted: Change = {
  ...reading,
  id: "change-5",
  operation: "delete_tag",
  repositories: { count: 3, example: "acme/rocket" },
};

const tagged: Change = {
  ...reading,
  operation: "assign_tags",
  repositories: { count: 1, example: "acme/rocket" },
  tags: [
    { id: "tag-1", name: "Reading" },
    { id: "tag-2", name: "Later" },
  ],
  createdTags: [],
};

const later: Change = {
  ...reading,
  id: "change-2",
  changedAt: new Date("2026-12-21T08:00:00Z"),
  tags: [{ id: "tag-2", name: "Later" }],
};

function rpcResult(value?: Connection[] | Activity | Undo): Reply {
  const [json, meta] = new StandardRPCJsonSerializer().serialize(value);

  return { body: { json, meta } };
}

function rpcError(code: string, status: number): Reply {
  return { body: { json: { defined: false, code, status } }, status };
}

/** What the simulated server knows. Tests change it while the page is open. */
interface Server {
  user: typeof ada | null;
  connections: Record<string, Connection[]>;
  list?: () => Reply | Promise<Reply>;
  revoke?: () => Reply | Promise<Reply>;
  changes?: Record<string, Change[]>;
  /** Answer instead of returning every change at once. */
  activity?: (body: string) => Reply | Promise<Reply>;
  undo?: () => Reply | Promise<Reply>;
}

async function answerActivity(
  server: Server,
  path: string,
  body: string,
  userId: string
) {
  if (path === undoPath) {
    return (
      (await server.undo?.()) ??
      rpcResult({ status: "undone", reversed: 0, skipped: 0 })
    );
  }

  if (!body.includes(`"${userId}-session"`)) {
    return rpcError("FORBIDDEN", 403);
  }

  return (
    (await server.activity?.(body)) ??
    rpcResult({ changes: server.changes?.[userId] ?? [], nextCursor: null })
  );
}

function serve(server: Server) {
  answer.mockImplementation(async (path, body) => {
    const { user } = server;

    if (path === "/api/auth/get-session") {
      return {
        body: user && { user, session: { id: `${user.id}-session` } },
      };
    }

    if (path === listPath && user) {
      return (
        (await server.list?.()) ??
        (body.includes(`"${user.id}-session"`)
          ? rpcResult(server.connections[user.id] ?? [])
          : rpcError("FORBIDDEN", 403))
      );
    }

    if ((path === activityPath || path === undoPath) && user) {
      return await answerActivity(server, path, body, user.id);
    }

    if (path === revokePath && user) {
      const failure = await server.revoke?.();

      if (failure) {
        return failure;
      }

      server.connections[user.id] = server.connections[user.id].filter(
        ({ id }) => !body.includes(`"${id}"`)
      );

      return rpcResult();
    }

    return { body: null };
  });

  return server;
}

function render(route: Parameters<typeof renderRoute>[1], path: string) {
  renderRoute(path, route, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={new QueryClient()}>
        {children}
      </QueryClientProvider>
    ),
  });
}

function checkSession() {
  act(() => {
    authClient.$store.notify("$sessionSignal");
  });
}

function open() {
  window.history.replaceState(null, "", "/settings/connections");
  render(
    { options: { component: () => <ConnectedApps endpoint={endpoint} /> } },
    "/settings/connections"
  );
  checkSession();
}

function sent(path: string) {
  return calls.mock.calls
    .filter(([called]) => called === path)
    .map(([, body]) => z.json().parse(JSON.parse(body)));
}

function shownCode() {
  return [...document.querySelectorAll("code")].map(
    ({ textContent }) => textContent
  );
}

/** What the page says about a connection, by label. */
function detailsOf(item: HTMLElement) {
  return Object.fromEntries(
    [...item.querySelectorAll("dt")].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent,
    ])
  );
}

async function connection(name: string) {
  const heading = await screen.findByRole("heading", { name });
  const item = heading.closest("li");

  if (!item) {
    throw new Error(`${name} is not in the list`);
  }

  return item;
}

async function askToRevoke(name: string) {
  const item = await connection(name);

  const trigger = within(item).getByRole("button", { name: `Revoke ${name}` });
  trigger.focus();
  fireEvent.click(trigger);

  const dialog = await screen.findByRole("alertdialog", {
    name: `Revoke access for ${name}?`,
  });

  return {
    trigger,
    dialog,
    confirm: () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Revoke access" })
      );
    },
  };
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  const spy = vi.fn<typeof writeText>(writeText);
  // jsdom has no clipboard.
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: spy },
  });

  return spy;
}

function reset() {
  cleanup();
  calls.mockReset();
  answer.mockReset();
  delete document.documentElement.dataset.agentAccess;
  // The client keeps the last session it saw.
  const { session } = authClient.$store.atoms;
  session.set({ ...session.get(), data: null });
}

describe("connected apps", () => {
  afterEach(reset);

  afterAll(cleanSessionStore);

  it("gives setup steps for each client", async () => {
    serve({ user: ada, connections: {} });
    open();

    await screen.findByRole("heading", { name: "Connect an agent" });

    expect(shownCode()).toStrictEqual([
      endpoint,
      `codex mcp add hoshino --url ${endpoint}`,
      "codex mcp login hoshino",
    ]);

    // The arrow keys move between clients.
    const first = screen.getByRole("tab", { name: "Codex" });
    act(() => {
      first.focus();
    });
    fireEvent.keyDown(first, { key: "ArrowRight" });

    await waitFor(() => {
      expect(shownCode()).toStrictEqual([
        endpoint,
        `claude mcp add --transport http --scope user hoshino ${endpoint}`,
        "claude mcp login hoshino",
      ]);
    });

    const second = screen.getByRole("tab", { name: "Claude Code" });

    expect(document.activeElement).toBe(second);

    fireEvent.keyDown(second, { key: "ArrowRight" });

    await screen.findByText(/dynamic client registration/u);
  });

  it("helps when an agent has no Hoshino tools or old results", async () => {
    serve({ user: ada, connections: {} });
    open();

    await screen.findByRole("heading", { name: "If something is missing" });

    expect(
      screen.getByText(/limit.*no Hoshino tools.*new session.*24 hours/u)
    ).toBeTruthy();
    expect(screen.getByText(/last sync.*cannot start one/u)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Privacy policy" }).getAttribute("href")
    ).toBe("/privacy");
  });

  it("copies the URL and says so", async () => {
    const writeText = stubClipboard(async () => {
      await Promise.resolve();
    });

    serve({ user: ada, connections: {} });
    open();

    fireEvent.click(
      await screen.findByRole("button", { name: "Copy MCP URL" })
    );

    await screen.findByText("MCP URL copied");

    expect(writeText).toHaveBeenCalledExactlyOnceWith(endpoint);
  });

  it("explains how to copy when the browser refuses", async () => {
    stubClipboard(async () => {
      await Promise.reject(new Error("denied"));
    });
    serve({ user: ada, connections: {} });
    open();

    fireEvent.click(
      await screen.findByRole("button", { name: "Copy MCP URL" })
    );

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Could not copy. Select the text and copy it instead."
    );
  });

  it("shows what each connection can access and when it was used", async () => {
    serve({ user: ada, connections: { ada: [codex, claude] } });
    open();

    expect(detailsOf(await connection("Codex"))).toStrictEqual({
      "Can access": "Public repositories, Read tags",
      Connected: "Dec 20, 2026, 9:30:05.123 AM UTC",
      "Last used": "Dec 28, 2026, 5:05 PM UTC",
    });
    expect(detailsOf(await connection("Claude Code"))).toStrictEqual({
      "Can access": "Public repositories",
      Connected: "Dec 10, 2026, 12:00:00.000 PM UTC",
      "Last used": "Not used yet",
    });
  });

  it("explains an empty list", async () => {
    serve({ user: ada, connections: {} });
    open();

    await expect(
      screen.findByText("No agents connected")
    ).resolves.toBeTruthy();
  });

  it("recovers from a failed load", async () => {
    const server = serve({
      user: ada,
      connections: { ada: [codex] },
      list: () => rpcError("INTERNAL_SERVER_ERROR", 500),
    });

    open();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toMatch(/Could not load your connections/u);

    delete server.list;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    await connection("Codex");

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says what revoking does before it happens", async () => {
    serve({ user: ada, connections: { ada: [codex] } });
    open();

    const { dialog } = await askToRevoke("Codex");

    expect(dialog.textContent).toContain("Dec 20, 2026, 9:30:05.123 AM UTC");
    expect(dialog.textContent).toMatch(/you stay signed in/u);
    expect(dialog.textContent).toMatch(/may keep copies/u);
    expect(sent(revokePath)).toStrictEqual([]);
  });

  it("revokes one connection and reports it", async () => {
    serve({ user: ada, connections: { ada: [codex, claude] } });
    open();

    const { confirm } = await askToRevoke("Codex");
    confirm();

    const notice = await screen.findByText(
      "Codex can no longer access your library."
    );

    // The button that opened the dialog is gone, so focus needs a new place.
    await waitFor(() => {
      expect(document.activeElement).toBe(notice);
    });
    await connection("Claude Code");

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Codex" })).toBeNull();
    expect(sent(revokePath)).toStrictEqual([
      { json: { connectionId: "codex-1", sessionId: "ada-session" } },
    ]);
  });

  it("asks the server only about connections", async () => {
    serve({ user: ada, connections: { ada: [codex] } });
    open();

    const { confirm } = await askToRevoke("Codex");
    confirm();
    await screen.findByText("No agents connected");

    // A sync or any read of the library would appear here.
    const procedures = calls.mock.calls
      .map(([path]) => path)
      .filter((path) => path.startsWith("/api/rpc/"));

    expect(new Set(procedures)).toStrictEqual(
      new Set([listPath, revokePath, activityPath])
    );
  });

  it("keeps the connection when the user cancels", async () => {
    serve({ user: ada, connections: { ada: [codex] } });
    open();

    const { trigger, dialog } = await askToRevoke("Codex");

    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(dialog).getByRole("button", { name: "Cancel" })
      );
    });

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger);
    });

    expect(sent(revokePath)).toStrictEqual([]);

    await connection("Codex");
  });

  it("keeps the connection listed when revoking fails", async () => {
    const server = serve({
      user: ada,
      connections: { ada: [codex] },
      revoke: () => rpcError("INTERNAL_SERVER_ERROR", 500),
    });

    open();

    const { dialog, confirm } = await askToRevoke("Codex");
    confirm();

    await expect(within(dialog).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Could not revoke access. The agent may still be connected. Try again."
    );

    delete server.revoke;
    confirm();

    await screen.findByText("Codex can no longer access your library.");
  });

  it("replaces the connections when another account signs in", async () => {
    const server = serve({
      user: ada,
      connections: { ada: [codex], "ada-work": [claude] },
    });

    open();
    await connection("Codex");

    server.user = work;
    checkSession();
    await connection("Claude Code");

    expect(screen.queryByRole("heading", { name: "Codex" })).toBeNull();

    server.user = null;
    checkSession();
    await screen.findByRole("button", { name: "Sign in with GitHub" });

    expect(screen.queryByRole("heading", { name: "Claude Code" })).toBeNull();
  });

  it("drops a list that arrives after the account changed", async () => {
    const late = createControlledPromise<Reply>();

    const server = serve({
      user: ada,
      connections: { "ada-work": [claude] },
      list: async () => await late,
    });

    open();
    await screen.findByText("Loading connections…");

    delete server.list;
    server.user = work;
    checkSession();
    await connection("Claude Code");
    await act(async () => {
      late.resolve(rpcResult([codex]));
      await late;
    });

    expect(screen.queryByRole("heading", { name: "Codex" })).toBeNull();
  });

  it("checks the session again when the server no longer accepts it", async () => {
    const server = serve({
      user: ada,
      connections: { ada: [codex], "ada-work": [claude] },
    });

    open();

    const { confirm } = await askToRevoke("Codex");

    // Another tab signed in to a different account.
    server.user = work;
    server.revoke = () => rpcError("FORBIDDEN", 403);
    confirm();

    await connection("Claude Code");

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Codex" })).toBeNull();
  });

  it("returns here after signing in", async () => {
    serve({ user: null, connections: {} });
    open();

    fireEvent.click(
      await screen.findByRole("button", { name: "Sign in with GitHub" })
    );

    await waitFor(() => {
      expect(sent("/api/auth/sign-in/social")).toStrictEqual([
        {
          provider: "github",
          callbackURL: `${window.location.origin}/settings/connections`,
        },
      ]);
    });

    expect(sent(listPath)).toStrictEqual([]);
  });
});

async function askToUndo(tag: string) {
  return await askToUndoChange(`Created tag “${tag}”`);
}

async function askToUndoChange(title: string) {
  const item = await connection(title);
  const button = within(item).getByRole("button", { name: "Undo" });
  button.focus();
  fireEvent.click(button);

  return item;
}

describe("agent activity", () => {
  afterEach(reset);

  afterAll(cleanSessionStore);

  it("shows which connection changed what and when", async () => {
    serve({
      user: ada,
      connections: {},
      changes: {
        ada: [
          reading,
          { ...later, undoneAt: new Date("2026-12-22T10:00:00Z") },
        ],
      },
    });
    open();

    const recent = await connection("Created tag “Reading”");

    expect(detailsOf(recent)).toStrictEqual({
      Agent: "Codex",
      Connected: "Dec 20, 2026, 9:30:05.123 AM UTC",
      Changed: "Dec 28, 2026, 5:05 PM UTC",
    });

    const undone = await connection("Created tag “Later”");

    expect(detailsOf(undone).Undone).toBe("Dec 22, 2026, 10:00 AM UTC");
    expect(within(undone).queryByRole("button")).toBeNull();
  });

  it("explains an empty history", async () => {
    serve({ user: ada, connections: {} });
    open();

    await expect(
      screen.findByText("No changes in the last 30 days")
    ).resolves.toBeTruthy();
  });

  it("undoes a change and keeps the keyboard in place", async () => {
    const server = serve({
      user: ada,
      connections: {},
      changes: { ada: [reading] },
    });

    server.undo = () => {
      server.changes = { ada: [{ ...reading, undoneAt: new Date() }] };

      return rpcResult({ status: "undone", reversed: 0, skipped: 0 });
    };

    open();

    const item = await askToUndo("Reading");
    const notice = await within(item).findByText(/^Undone\./u);

    expect(document.activeElement).toBe(notice);
    expect(within(item).queryByRole("button")).toBeNull();
    expect(detailsOf(item)).toHaveProperty("Undone");
    expect(sent(undoPath)).toStrictEqual([
      { json: { changeId: "change-1", sessionId: "ada-session" } },
    ]);
  });

  it.each<[string, Undo, RegExp]>([
    [
      "used",
      { status: "conflict", reason: "in_use", repositories: 2 },
      /on 2 repositories.*inactive ones/u,
    ],
    [
      "edited",
      { status: "conflict", reason: "changed" },
      /edited after the agent created it/u,
    ],
    ["deleted", { status: "conflict", reason: "deleted" }, /already deleted/u],
  ])(
    "explains why a tag that was %s stays as it is",
    async (_, result, text) => {
      serve({
        user: ada,
        connections: {},
        changes: { ada: [reading] },
        undo: () => rpcResult(result),
      });
      open();

      const item = await askToUndo("Reading");
      await within(item).findByText(text);

      expect(detailsOf(item)).not.toHaveProperty("Undone");
      expect(document.activeElement).toBe(
        within(item).getByRole("button", { name: "Undo" })
      );
    }
  );

  it.each<[Undo, RegExp]>([
    [{ status: "undone", reversed: 0, skipped: 0 }, /called “Reading” again/u],
    [
      { status: "conflict", reason: "name_taken" },
      /another tag is now called “Reading”/u,
    ],
    [
      { status: "conflict", reason: "changed" },
      /was edited after this rename/u,
    ],
  ])(
    "shows both names of a renamed tag and undoes it: %o",
    async (result, text) => {
      serve({
        user: ada,
        connections: {},
        changes: { ada: [renamed] },
        undo: () => rpcResult(result),
      });
      open();

      const item = await connection("Renamed tag “Reading” to “Books”");
      fireEvent.click(within(item).getByRole("button", { name: "Undo" }));

      const outcome = await within(item).findByText(text);

      expect(outcome.tagName).toBe("OUTPUT");
    }
  );

  it.each<[Undo, RegExp]>([
    [
      { status: "undone", reversed: 3, skipped: 0 },
      /“Reading” is back on 3 repositories\.$/u,
    ],
    [
      { status: "undone", reversed: 0, skipped: 0 },
      /“Reading” is back in your library\.$/u,
    ],
    [
      { status: "undone", reversed: 2, skipped: 1 },
      /back on 2 repositories\. Skipped 1 repository that Hoshino no longer has/u,
    ],
    [
      { status: "conflict", reason: "name_taken" },
      /another tag is now called “Reading”\. Rename or delete that tag/u,
    ],
  ])("shows a deleted tag and what undo restored: %o", async (result, text) => {
    serve({
      user: ada,
      connections: {},
      changes: { ada: [deleted] },
      undo: () => rpcResult(result),
    });
    open();

    const item = await connection(
      "Deleted tag “Reading”, which was on 3 repositories"
    );

    fireEvent.click(within(item).getByRole("button", { name: "Undo" }));

    const outcome = await within(item).findByText(text);

    expect(outcome.tagName).toBe("OUTPUT");
  });

  it("keeps showing what undoing a deletion could not restore", async () => {
    serve({
      user: ada,
      connections: {},
      changes: {
        ada: [
          { ...deleted, undoneAt: new Date(), reversed: 2, skipped: 1 },
          {
            ...deleted,
            id: "change-6",
            repositories: { count: 0, example: null },
          },
        ],
      },
    });
    open();

    const item = await connection(
      "Deleted tag “Reading”, which was on 3 repositories"
    );

    expect(item.textContent).toContain(
      "1 tag assignment, repository no longer in Hoshino"
    );
    expect(item.textContent).not.toContain("edited later");

    await connection("Deleted tag “Reading”");
  });

  it("names the repository whose tags changed", async () => {
    serve({
      user: ada,
      connections: {},
      changes: {
        ada: [
          tagged,
          { ...tagged, id: "change-3", operation: "unassign_tags" },
          {
            ...tagged,
            id: "change-4",
            repositories: { count: 12, example: "acme/rocket" },
          },
        ],
      },
    });
    open();

    await connection("Added “Reading”, “Later” to acme/rocket");
    await connection("Removed “Reading”, “Later” from acme/rocket");

    expect(
      screen.getByRole("heading", {
        name: "Added “Reading”, “Later” to 12 repositories",
      })
    ).toBeTruthy();
  });

  it("shows what undo reversed and what it skipped", async () => {
    const server = serve({
      user: ada,
      connections: {},
      changes: { ada: [tagged] },
    });

    server.undo = () => {
      server.changes = {
        ada: [{ ...tagged, undoneAt: new Date(), reversed: 1, skipped: 1 }],
      };

      return rpcResult({ status: "undone", reversed: 1, skipped: 1 });
    };

    open();

    const item = await askToUndoChange(
      "Added “Reading”, “Later” to acme/rocket"
    );

    const notice = await within(item).findByText(/^Undone\./u);

    expect(notice.textContent).toBe(
      "Undone. Reversed 1 tag assignment. Skipped 1 that was edited after the agent’s change."
    );
    expect(document.activeElement).toBe(notice);
    expect(detailsOf(item)).toMatchObject({
      Reversed: "1 tag assignment",
      Skipped: "1 tag assignment, edited later",
    });

    // Still there when the owner comes back.
    cleanup();
    open();
    const again = await connection("Added “Reading”, “Later” to acme/rocket");

    expect(detailsOf(again)).toMatchObject({
      Reversed: "1 tag assignment",
      Skipped: "1 tag assignment, edited later",
    });
    expect(within(again).queryByRole("button")).toBeNull();
  });

  it("names new tags and those that undo kept", async () => {
    const change = { ...tagged, createdTags: ["Reading", "Later"] };

    serve({
      user: ada,
      connections: {},
      changes: {
        ada: [
          change,
          {
            ...change,
            id: "change-3",
            repositories: { count: 1, example: "acme/lander" },
            undoneAt: new Date(),
            keptTags: ["Later"],
          },
        ],
      },
    });
    open();

    const fresh = await connection("Added “Reading”, “Later” to acme/rocket");
    const undone = await connection("Added “Reading”, “Later” to acme/lander");

    expect(detailsOf(fresh)).toHaveProperty("New tags", "“Reading”, “Later”");
    expect(detailsOf(fresh)).not.toHaveProperty("Kept");
    expect(detailsOf(undone)).toHaveProperty(
      "Kept",
      "“Later”, edited or still in use"
    );
  });

  it("counts the tags of a large batch instead of naming them all", async () => {
    serve({
      user: ada,
      connections: {},
      changes: {
        ada: [
          {
            ...tagged,
            repositories: { count: 500, example: "acme/rocket" },
            tags: Array.from({ length: 8 }, (_, index) => ({
              id: `tag-${index}`,
              name: `T${index}`,
            })),
          },
        ],
      },
    });
    open();

    await expect(
      connection(
        "Added “T0”, “T1”, “T2”, “T3”, “T4” and 3 more tags to 500 repositories"
      )
    ).resolves.toBeTruthy();
  });

  it("explains when every assignment was edited later", async () => {
    serve({
      user: ada,
      connections: {},
      changes: { ada: [tagged] },
      undo: () =>
        rpcResult({ status: "conflict", reason: "edited", skipped: 2 }),
    });
    open();

    const item = await askToUndoChange(
      "Added “Reading”, “Later” to acme/rocket"
    );

    await within(item).findByText(
      /^Nothing undone\. Skipped 2 tag assignments that were edited/u
    );

    expect(detailsOf(item)).not.toHaveProperty("Undone");
    expect(within(item).getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("says when undo failed or the change expired", async () => {
    const server = serve({
      user: ada,
      connections: {},
      changes: { ada: [reading] },
      undo: () => rpcError("INTERNAL_SERVER_ERROR", 500),
    });

    open();

    const item = await askToUndo("Reading");

    await expect(within(item).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Could not undo this change. Try again."
    );

    server.undo = () => rpcError("NOT_FOUND", 404);
    await askToUndo("Reading");
    await within(item).findByText(/keeps changes for 30 days/u);
  });

  it("loads older changes and continues from the first one", async () => {
    const { changedAt } = reading;

    serve({
      user: ada,
      connections: {},
      activity: (body) =>
        body.includes('"cursor"')
          ? rpcResult({ changes: [later], nextCursor: null })
          : rpcResult({
              changes: [reading],
              nextCursor: { changedAt, id: reading.id },
            }),
    });
    open();

    fireEvent.click(
      await screen.findByRole("button", { name: "Show older changes" })
    );

    const older = await screen.findByRole("heading", {
      name: "Created tag “Later”",
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(older);
    });

    expect(
      screen.queryByRole("button", { name: "Show older changes" })
    ).toBeNull();

    await connection("Created tag “Reading”");
  });

  it("recovers from a failed load", async () => {
    const server = serve({
      user: ada,
      connections: {},
      changes: { ada: [reading] },
      activity: () => rpcError("INTERNAL_SERVER_ERROR", 500),
    });

    open();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toMatch(/Could not load your activity/u);

    delete server.activity;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await connection("Created tag “Reading”");
  });

  it("belongs to the account that is signed in", async () => {
    const server = serve({
      user: ada,
      connections: {},
      changes: { ada: [reading], "ada-work": [later] },
    });

    open();
    await connection("Created tag “Reading”");

    // Another tab signed in to a different account.
    server.user = work;
    server.undo = () => rpcError("FORBIDDEN", 403);
    await askToUndo("Reading");
    await connection("Created tag “Later”");

    expect(
      screen.queryByRole("heading", { name: "Created tag “Reading”" })
    ).toBeNull();
  });
});

describe("the way to connected apps from the library", () => {
  afterEach(reset);

  afterAll(cleanSessionStore);

  const name = "Connected apps";

  it("appears for a signed-in user while agent access is on", async () => {
    document.documentElement.dataset.agentAccess = "1";
    const server = serve({ user: ada, connections: {} });
    render(HomeRoute, "/");
    checkSession();

    const link = await screen.findByRole("link", { name });

    expect(link.getAttribute("href")).toBe("/settings/connections");

    server.user = null;
    checkSession();
    await screen.findByRole("button", { name: "Sign in with GitHub" });

    expect(screen.queryByRole("link", { name })).toBeNull();
  });

  it("leads to recovery while agent access is off", async () => {
    serve({ user: ada, connections: {} });
    render(HomeRoute, "/");
    checkSession();
    await screen.findByRole("button", { name: "Sign out (Ada)" });

    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(
      "/settings/connections"
    );
  });
});
