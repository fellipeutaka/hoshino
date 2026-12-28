// @vitest-environment jsdom

import { createORPCClient } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRouter,
  createRootRoute,
  createMemoryHistory,
  RouterContextProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { authClient } from "#/lib/auth-client.ts";
import { Route } from "#/routes/index.tsx";

// Better Auth captures fetch when creating the client.
const request = vi.hoisted(() => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);

  return fetchMock;
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- The server RPC client imports cloudflare:workers, which is unavailable in jsdom.
vi.mock(import("#/lib/orpc.ts"), () => {
  const client = createORPCClient<typeof import("#/lib/orpc.ts").client>({
    call() {
      throw new Error("Unexpected RPC request");
    },
  });

  return { client, orpc: createTanstackQueryUtils(client) };
});

function sourceLink() {
  const link = screen.getByRole("link", {
    name: "Hoshino source repository on GitHub",
  });

  expect(link.getAttribute("href")).toBe(
    "https://github.com/fellipeutaka/hoshino"
  );

  return link;
}

function expectPrivacyLink() {
  const link = screen.getByRole("link", { name: "Privacy policy" });

  expect(link.closest("header")).not.toBeNull();
  expect(link.getAttribute("href")).toBe("/privacy");
}

describe("home route header", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps the source link focused and privacy policy available across session changes", async () => {
    request
      .mockResolvedValueOnce(
        Response.json({
          user: { id: "ada", name: "Ada" },
          session: { id: "session" },
        })
      )
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json(null));

    if (!Route.options.component) {
      throw new Error("Missing home route component");
    }

    const client = new QueryClient({
      defaultOptions: { queries: { enabled: false } },
    });

    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory(),
    });

    render(
      <QueryClientProvider client={client}>
        <RouterContextProvider router={router}>
          {createElement(Route.options.component)}
        </RouterContextProvider>
      </QueryClientProvider>
    );

    sourceLink().focus();

    expect(document.activeElement).toBe(sourceLink());

    expectPrivacyLink();

    await screen.findByRole("button", { name: "Sign out (Ada)" });

    expect(document.activeElement).toBe(sourceLink());

    expectPrivacyLink();

    await act(async () => {
      await authClient.signOut();
    });

    await screen.findByRole("button", { name: "Sign in with GitHub" });

    expect(document.activeElement).toBe(sourceLink());

    expectPrivacyLink();
  });
});
