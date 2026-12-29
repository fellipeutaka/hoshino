// @vitest-environment jsdom

import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { authClient } from "#/lib/auth-client.ts";
import { Route } from "#/routes/connect.tsx";

import { renderRoute } from "./render-route.tsx";

// Better Auth captures fetch when creating the client.
const { answers, session, describeRequest } = vi.hoisted(() => {
  interface Reply {
    body: object | null;
    status?: number;
  }

  const mocks = {
    answers: vi.fn<(path: string, body: string) => Reply>(),
    session: vi.fn<() => Reply>(),
    describeRequest: vi.fn<() => Reply>(),
  };

  function reply(url: string, body: string) {
    if (url.endsWith("/get-session")) {
      return mocks.session();
    }

    return url.includes("/api/rpc/")
      ? mocks.describeRequest()
      : mocks.answers(new URL(url).pathname, body);
  }

  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);

      const sent = await new Response(options?.body).text();
      const { body, status } = reply(url, sent);

      return Response.json(body, { status });
    }
  );

  return mocks;
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- Use the browser transport in jsdom without importing cloudflare:workers.
vi.mock(import("#/lib/orpc.ts"), () => {
  const client = createORPCClient<typeof import("#/lib/orpc.ts").client>(
    new RPCLink({ url: "http://localhost/api/rpc", fetch: globalThis.fetch })
  );

  return { client, orpc: createTanstackQueryUtils(client) };
});

const query = "client_id=synthetic&scope=stars%3Aread+tags%3Awrite&sig=valid";
const ada = { id: "ada", name: "Ada" };

function requested(permissions: string[]) {
  describeRequest.mockReturnValue({
    body: {
      json: {
        clientName: "Synthetic agent",
        destination: "127.0.0.1:8976",
        permissions,
      },
    },
  });
}

function open(user: typeof ada | null) {
  window.history.replaceState(null, "", `/connect?${query}`);
  session.mockReturnValue({
    body: user && { user, session: { id: `${user.id}-session` } },
  });
  renderRoute("/connect", Route, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={new QueryClient()}>
        {children}
      </QueryClientProvider>
    ),
  });
  act(() => {
    authClient.$store.notify("$sessionSignal");
  });
}

async function sentAnswer() {
  await waitFor(() => {
    expect(answers).toHaveBeenCalledOnce();
  });

  const [[path, body]] = answers.mock.calls;
  const answer: unknown = JSON.parse(body);

  return { path, answer };
}

describe("connection request", () => {
  afterEach(() => {
    cleanup();
    answers.mockReset();
    session.mockReset();
    describeRequest.mockReset();
  });

  it("grants only public repositories even when the agent asks for more", async () => {
    requested(["stars:read", "tags:write"]);
    answers.mockReturnValue({
      body: { redirect: true, url: `${window.location.origin}/connect#done` },
    });
    open(ada);

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    await expect(sentAnswer()).resolves.toStrictEqual({
      path: "/api/auth/oauth2/consent",
      answer: {
        accept: true,
        oauth_query: query,
        scope: "stars:read offline_access",
        sessionId: "ada-session",
      },
    });

    await expect(
      screen.findByText("Returning to your agent…")
    ).resolves.toBeTruthy();
  });

  it("names the client, the account and where the answer goes, and can decline", async () => {
    requested(["stars:read"]);
    answers.mockReturnValue({
      body: { redirect: true, url: `${window.location.origin}/connect#denied` },
    });
    open(ada);

    const decline = await screen.findByRole("button", { name: "Decline" });

    expect(screen.getByText("Synthetic agent")).toBeTruthy();
    expect(screen.getByText("Ada")).toBeTruthy();
    expect(screen.getByText(/127\.0\.0\.1:8976/u)).toBeTruthy();

    fireEvent.click(decline);

    await expect(sentAnswer()).resolves.toStrictEqual({
      path: "/api/auth/oauth2/consent",
      answer: {
        accept: false,
        oauth_query: query,
        sessionId: "ada-session",
      },
    });
  });

  it("offers no approval when public repositories were not requested", async () => {
    requested(["tags:read"]);
    open(ada);

    await screen.findByRole("button", { name: "Decline" });

    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("returns to the same request after signing in", async () => {
    answers.mockReturnValue({ body: { url: "#github" } });
    open(null);

    fireEvent.click(
      await screen.findByRole("button", { name: "Sign in with GitHub" })
    );

    await expect(sentAnswer()).resolves.toStrictEqual({
      path: "/api/auth/sign-in/social",
      answer: {
        provider: "github",
        callbackURL: `${window.location.origin}/connect?${query}`,
      },
    });
  });

  it("tells the user to start again when the request expired", async () => {
    describeRequest.mockReturnValue({
      body: { json: { defined: false, code: "NOT_FOUND", status: 404 } },
      status: 404,
    });
    open(ada);

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "This request is invalid or has expired. Start again from your agent."
    );
  });

  it("reports an answer that could not be sent and allows a retry", async () => {
    requested(["stars:read"]);
    answers.mockReturnValue({ body: { code: "SESSION_CHANGED" }, status: 403 });
    open(ada);

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      expect.stringContaining("Could not send your answer.")
    );
    expect(screen.getByRole("button", { name: "Approve" })).toHaveProperty(
      "disabled",
      false
    );
  });
});
