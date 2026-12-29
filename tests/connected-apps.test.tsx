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
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ConnectedApps } from "#/features/connections/components/connected-apps.tsx";
import { authClient } from "#/lib/auth-client.ts";
import type { client } from "#/lib/orpc.ts";
import { Route as HomeRoute } from "#/routes/index.tsx";

import { renderRoute } from "./render-route.tsx";

type Connection = Awaited<ReturnType<typeof client.connections.list>>[number];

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

const ada = { id: "ada", name: "Ada", email: "ada@example.com" };
const work = { id: "ada-work", name: "Ada Work", email: "ada@work.example" };

const codex: Connection = {
  id: "codex-1",
  clientName: "Codex",
  permissions: ["stars:read", "tags:read"],
  connectedAt: new Date("2026-12-20T09:30:00Z"),
  lastUsedAt: new Date("2026-12-28T17:05:00Z"),
};

const claude: Connection = {
  id: "claude-1",
  clientName: "Claude Code",
  permissions: ["stars:read"],
  connectedAt: new Date("2026-12-10T12:00:00Z"),
  lastUsedAt: null,
};

function rpcResult(value?: Connection[]): Reply {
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
      Connected: "Dec 20, 2026, 9:30 AM UTC",
      "Last used": "Dec 28, 2026, 5:05 PM UTC",
    });
    expect(detailsOf(await connection("Claude Code"))).toStrictEqual({
      "Can access": "Public repositories",
      Connected: "Dec 10, 2026, 12:00 PM UTC",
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

    expect(dialog.textContent).toMatch(/Dec 20, 2026, 9:30 AM UTC/u);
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

    expect(new Set(procedures)).toStrictEqual(new Set([listPath, revokePath]));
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

describe("the way to connected apps from the library", () => {
  afterEach(reset);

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

  it("does not appear while agent access is off", async () => {
    serve({ user: ada, connections: {} });
    render(HomeRoute, "/");
    checkSession();
    await screen.findByRole("button", { name: "Sign out (Ada)" });

    expect(screen.queryByRole("link", { name })).toBeNull();
  });
});
