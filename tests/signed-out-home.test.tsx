// @vitest-environment jsdom

import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { Route } from "#/routes/index.tsx";

import { renderRoute } from "./render-route.tsx";

// Better Auth captures fetch when creating the client.
const request = vi.hoisted(() => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);

  return fetchMock;
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- Use the browser transport in jsdom without importing cloudflare:workers.
vi.mock(import("#/lib/orpc.ts"), () => {
  const client = createORPCClient<typeof import("#/lib/orpc.ts").client>(
    new RPCLink({ url: "http://localhost/api/rpc", fetch: request })
  );

  return { client, orpc: createTanstackQueryUtils(client) };
});

function requestPaths() {
  return request.mock.calls.map(
    ([input]) =>
      new URL(
        input instanceof Request ? input.url : input,
        window.location.origin
      ).pathname
  );
}

async function visitHome() {
  request.mockResolvedValue(Response.json(null));

  const client = new QueryClient();
  renderRoute("/", Route, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });

  const signIn = await screen.findByRole("button", {
    name: "Sign in with GitHub",
  });

  expect(
    requestPaths().filter((path) => path !== "/api/auth/get-session")
  ).toStrictEqual([]);

  return signIn;
}

describe("signed-out home", () => {
  afterEach(() => {
    cleanup();
    request.mockClear();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("shows how to combine an owner, primary languages and an attribute, then organize matches with tags", async () => {
    await visitHome();

    expect(
      screen.getByText(/denoland.*Rust or TypeScript.*archived/iu)
    ).toBeDefined();
    expect(screen.getByText(/tag.*Try next/iu)).toBeDefined();
  });

  it("offers a full-size view of the filtered library example", async () => {
    await visitHome();

    const image = screen.getByRole("img", {
      name: /denoland\/deno.*denoland\/std.*Try next/iu,
    });

    const fullSize = screen.getByRole("link", { name: /full.size/iu });

    expect(fullSize.getAttribute("href")).toBe(image.getAttribute("src"));
  });

  it("explains GitHub access and manual sync without exposing library controls", async () => {
    await visitHome();

    expect(screen.getByRole("main").textContent).toMatch(
      /profile.*email addresses.*repo.*read and write access.*public and private repositories/iu
    );
    expect(screen.getByRole("main").textContent).toContain(
      "only when you choose Sync starred repos"
    );
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Sync starred repos" })
    ).toBeNull();
  });

  it("starts GitHub sign-in with a return to the home page", async () => {
    const signIn = await visitHome();

    request.mockResolvedValueOnce(Response.json({ redirect: false }));
    fireEvent.click(signIn);
    await waitFor(() => {
      expect(requestPaths().at(-1)).toBe("/api/auth/sign-in/social");
    });

    const body = await new Response(
      request.mock.calls.at(-1)?.[1]?.body
    ).json();

    expect(body).toMatchObject({
      provider: "github",
      callbackURL: "/",
    });
  });
});
