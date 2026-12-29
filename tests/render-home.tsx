import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, vi } from "vitest";

import { Route } from "#/routes/index.tsx";

import { cleanSessionStore } from "./fixtures/clean-session.ts";
import { renderRoute } from "./render-route.tsx";

afterAll(cleanSessionStore);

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

afterEach(() => {
  cleanup();
  request.mockReset();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

export { request };

export function renderHome(client = new QueryClient()) {
  renderRoute("/", Route, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}
