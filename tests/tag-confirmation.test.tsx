// @vitest-environment jsdom

import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { StandardRPCJsonSerializer } from "@orpc/client/standard";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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

import { TagConfirmation } from "#/features/connections/components/tag-confirmation.tsx";
import { authClient } from "#/lib/auth-client.ts";
import type { client } from "#/lib/orpc.ts";

import { cleanSessionStore } from "./fixtures/clean-session.ts";
import { renderRoute } from "./render-route.tsx";

type Confirmation = Awaited<ReturnType<typeof client.confirmations.get>>;

interface Reply {
  body: object | null;
  status?: number;
}

// Better Auth captures fetch when creating the client.
const { calls, answer } = vi.hoisted(() => {
  const mocks = {
    calls: vi.fn<(path: string, body: string) => void>(),
    answer: vi.fn<(path: string, body: string) => Reply>(),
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
      const reply = mocks.answer(path, content);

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

const path = "/settings/confirmations/request-1";
const getPath = "/api/rpc/confirmations/get";
const approvePath = "/api/rpc/confirmations/approve";
const declinePath = "/api/rpc/confirmations/decline";

const ada = { id: "ada", name: "Ada", email: "ada@example.com" };
const work = { id: "ada-work", name: "Ada Work", email: "ada@work.example" };

const pending: Confirmation = {
  id: "request-1",
  operation: "rename_tag",
  clientName: "Codex",
  connectedAt: new Date("2026-12-20T09:30:00Z"),
  requestedAt: new Date("2026-12-28T17:05:00Z"),
  expiresAt: new Date("2026-12-28T17:20:00Z"),
  tag: { id: "tag-1", name: "Reading" },
  newName: "Books",
  status: "pending",
  problem: null,
  repositories: [
    {
      githubRepoId: 1,
      fullName: "acme/open",
      visibility: "public",
      isActive: true,
    },
    {
      githubRepoId: 2,
      fullName: "acme/secret",
      visibility: "private",
      isActive: true,
    },
    {
      githubRepoId: 3,
      fullName: "acme/gone",
      visibility: null,
      isActive: false,
    },
  ],
};

const deletion: Confirmation = {
  ...pending,
  operation: "delete_tag",
  newName: null,
};

function rpcResult(value: Confirmation): Reply {
  const [json, meta] = new StandardRPCJsonSerializer().serialize(value);

  return { body: { json, meta } };
}

function rpcError(code: string, status: number): Reply {
  return { body: { json: { defined: false, code, status } }, status };
}

/** What the simulated server knows. Tests change it while the page is open. */
interface Server {
  user: typeof ada | null;
  /** The account that owns the request. */
  owner: string;
  request: Confirmation;
  approve?: () => Reply;
}

function serve(changes: Partial<Server> = {}) {
  const server: Server = {
    user: ada,
    owner: "ada",
    request: pending,
    ...changes,
  };

  answer.mockImplementation((called, body) => {
    const { user } = server;

    if (called === "/api/auth/get-session") {
      return { body: user && { user, session: { id: `${user.id}-session` } } };
    }

    if (!called.startsWith("/api/rpc/confirmations/") || !user) {
      return { body: null };
    }

    if (!body.includes(`"${user.id}-session"`)) {
      return rpcError("FORBIDDEN", 403);
    }

    if (user.id !== server.owner) {
      return rpcError("NOT_FOUND", 404);
    }

    if (called === approvePath) {
      const reply = server.approve?.();

      if (reply) {
        return reply;
      }

      server.request = {
        ...server.request,
        status: "approved",
        repositories: [],
      };
    }

    if (called === declinePath) {
      server.request = {
        ...server.request,
        status: "declined",
        repositories: [],
      };
    }

    return rpcResult(server.request);
  });

  return server;
}

function checkSession() {
  act(() => {
    authClient.$store.notify("$sessionSignal");
  });
}

function open() {
  window.history.replaceState(null, "", path);
  renderRoute(
    path,
    {
      options: {
        component: () => <TagConfirmation confirmationId="request-1" />,
      },
    },
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient()}>
          {children}
        </QueryClientProvider>
      ),
    }
  );
  checkSession();
}

function sent(called: string) {
  return calls.mock.calls
    .filter(([requested]) => requested === called)
    .map(([, body]) => z.json().parse(JSON.parse(body)));
}

async function button(name: string) {
  return await screen.findByRole("button", { name });
}

function reset() {
  cleanup();
  calls.mockReset();
  answer.mockReset();
  // The client keeps the last session it saw.
  const { session } = authClient.$store.atoms;
  session.set({ ...session.get(), data: null });
}

describe("tag confirmation", () => {
  afterEach(reset);

  afterAll(cleanSessionStore);

  it("shows the whole change before anything happens", async () => {
    serve();
    open();

    await screen.findByRole("heading", {
      name: "Rename “Reading” to “Books”?",
    });

    expect(document.body.textContent).toMatch(
      /Codex.*Ada \(ada@example\.com\).*Dec 28, 2026, 5:20 PM UTC/u
    );

    // The agent cannot see all of these, so the page says which ones.
    const list = screen.getByRole("list", {
      name: "Repositories with this tag",
    });

    expect(
      within(list)
        .getAllByRole("listitem")
        .map(({ textContent }) => textContent)
    ).toStrictEqual([
      "acme/open ",
      "acme/secret Private",
      "acme/gone Unknown visibility, Inactive",
    ]);
    expect(document.body.textContent).toContain("3 repositories");

    expect([sent(getPath), sent(approvePath), sent(declinePath)]).toStrictEqual(
      [
        [{ json: { sessionId: "ada-session", confirmationId: "request-1" } }],
        [],
        [],
      ]
    );
  });

  it("says when no repository has the tag", async () => {
    serve({ request: { ...pending, repositories: [] } });
    open();

    await screen.findByText(/No repository has this tag/u);

    expect(screen.queryByRole("list")).toBeNull();
  });

  it("approves once and says what happened", async () => {
    serve();
    open();

    fireEvent.click(await button("Approve rename"));

    const outcome = await screen.findByText(/^Approved\./u);

    expect(outcome.textContent).toContain("renamed to “Books”");
    // The buttons are gone, so the keyboard continues at the outcome.
    expect(document.activeElement).toBe(outcome.closest("output"));
    expect(
      screen.queryByRole("button", { name: /rename|decline/iu })
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: "Connected apps" }).getAttribute("href")
    ).toBe("/settings/connections");
    expect(sent(approvePath)).toStrictEqual([
      { json: { sessionId: "ada-session", confirmationId: "request-1" } },
    ]);
  });

  it("shows what a deletion removes and approves it", async () => {
    serve({ request: deletion });
    open();

    await screen.findByRole("heading", { name: "Delete the tag “Reading”?" });

    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(document.body.textContent).toMatch(
      /removes it from every repository.*stay in your library.*This tag is on 3 repositories/u
    );

    fireEvent.click(await button("Delete tag"));

    const outcome = await screen.findByText(/^Approved\. The tag was deleted/u);

    expect(document.activeElement).toBe(outcome.closest("output"));
    expect(screen.getByRole("link", { name: "Connected apps" })).toBeTruthy();
    expect(sent(approvePath)).toHaveLength(1);
  });

  it("says when a tag to delete is already gone", async () => {
    const server = serve({ request: deletion });
    open();
    const approve = await button("Delete tag");

    // Another tab deleted it while this page was open.
    server.approve = () => {
      server.request = { ...deletion, problem: "deleted", repositories: [] };

      return rpcResult(server.request);
    };

    fireEvent.click(approve);
    await screen.findByText(/this tag was already deleted/u);

    expect(screen.queryByRole("button", { name: "Delete tag" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Decline" })
    );
  });

  it("declines without changing anything", async () => {
    serve();
    open();

    fireEvent.click(await button("Decline"));

    const outcome = await screen.findByText(/^Declined\./u);

    expect(document.activeElement).toBe(outcome.closest("output"));
    expect(sent(declinePath)).toHaveLength(1);
    expect(sent(approvePath)).toStrictEqual([]);
  });

  it.each([
    ["approved", /^Approved\./u],
    ["declined", /^Declined\./u],
    ["expired", /^This request has expired/u],
  ] as const)(
    "offers nothing for a request that is %s",
    async (status, text) => {
      serve({ request: { ...pending, status, repositories: [] } });
      open();

      await screen.findByText(text);

      expect(
        screen.queryByRole("button", { name: /rename|decline/iu })
      ).toBeNull();
      // Opening an old link is not an action, so the focus stays where it is.
      expect(document.activeElement).toBe(document.body);
    }
  );

  it.each([
    ["changed", /changed after the agent asked/u],
    ["deleted", /this tag was already deleted/u],
    ["name_taken", /another tag is already called “Books”/u],
    ["not_permitted", /can no longer change your tags/u],
  ] as const)("explains why it cannot approve: %s", async (problem, text) => {
    serve({ request: { ...pending, problem } });
    open();

    await screen.findByText(text);

    expect(screen.queryByRole("button", { name: "Approve rename" })).toBeNull();

    fireEvent.click(await button("Decline"));
    await screen.findByText(/^Declined\./u);
  });

  it("explains a change that arrived while the page was open", async () => {
    const server = serve();
    open();
    const approve = await button("Approve rename");

    server.approve = () => {
      server.request = { ...pending, problem: "changed" };

      return rpcResult(server.request);
    };

    fireEvent.click(approve);

    const alert = await screen.findByText(/changed after the agent asked/u);

    expect(alert.closest("[role=alert]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Approve rename" })).toBeNull();
    // The pressed button is gone, but the owner can still decline.
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Decline" })
    );
  });

  it("closes when the agent loses access while the page is open", async () => {
    const server = serve();
    open();
    const approve = await button("Approve rename");
    server.owner = "nobody";
    fireEvent.click(approve);

    await screen.findByText(/the agent may have lost access/u);

    expect(document.body.textContent).not.toMatch(/Reading|Books|Codex/u);
  });

  it("says when an answer failed and allows another try", async () => {
    const server = serve({
      approve: () => rpcError("INTERNAL_SERVER_ERROR", 500),
    });

    open();

    fireEvent.click(await button("Approve rename"));
    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Could not confirm your answer");

    server.approve = undefined;
    fireEvent.click(await button("Approve rename"));
    await screen.findByText(/^Approved\./u);
  });

  it("does not tell another account what the request is about", async () => {
    const server = serve({ user: work });
    open();

    await screen.findByText(
      /not available for Ada Work \(ada@work\.example\)/u
    );

    expect(document.body.textContent).not.toMatch(/Reading|Books|Codex/u);

    await button("Use another account");

    // The owner signs in and continues with the same link.
    server.user = ada;
    checkSession();
    await button("Approve rename");
  });

  it("replaces the request when another account signs in", async () => {
    const server = serve();
    open();
    await button("Approve rename");

    server.user = work;
    checkSession();

    await screen.findByText(/not available for Ada Work/u);

    expect(document.body.textContent).not.toMatch(/Reading|Books|Codex/u);
  });

  it("checks the session again when the server no longer accepts it", async () => {
    const server = serve();
    open();
    const approve = await button("Approve rename");

    // Another tab signed out.
    server.user = null;
    server.approve = () => rpcError("UNAUTHORIZED", 401);
    answer.mockImplementation((called) =>
      called === "/api/auth/get-session"
        ? { body: null }
        : rpcError("UNAUTHORIZED", 401)
    );
    fireEvent.click(approve);

    await button("Sign in with GitHub");

    expect(document.body.textContent).not.toMatch(/Reading|Books|Codex/u);
  });

  it("returns to the same link after signing in", async () => {
    serve({ user: null });
    open();

    fireEvent.click(await button("Sign in with GitHub"));

    await waitFor(() => {
      expect(sent("/api/auth/sign-in/social")).toStrictEqual([
        {
          provider: "github",
          callbackURL: `${window.location.origin}${path}`,
        },
      ]);
    });

    expect(sent(getPath)).toStrictEqual([]);
  });
});
