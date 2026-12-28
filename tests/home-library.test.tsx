// @vitest-environment jsdom

import { createORPCClient } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createControlledPromise } from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "#/components/ui/toast.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { Route } from "#/routes/index.tsx";

const { session, sync, tags } = vi.hoisted(() => {
  const getSession = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", getSession);

  return {
    session: getSession,
    sync: vi.fn<() => void>(),
    tags: vi.fn<() => Promise<{ id: string; name: string }[]>>(),
  };
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- The Worker RPC transport imports cloudflare:workers, which is unavailable in jsdom.
vi.mock(import("#/lib/orpc.ts"), () => {
  const client = createORPCClient<typeof import("#/lib/orpc.ts").client>({
    async call(path) {
      switch (path.join("/")) {
        case "stars/list": {
          return { items: [], total: 0, pageSize: 25 };
        }

        case "stars/facets": {
          return { owners: [], languages: [] };
        }

        case "tags/list": {
          return await tags();
        }

        case "stars/sync": {
          sync();

          return { count: 0, partial: false };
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

async function openLibrary() {
  if (!Route.options.component) {
    throw new Error("Missing home route component");
  }

  session.mockResolvedValueOnce(signedIn("Ada"));
  tags.mockResolvedValue([{ id: "1", name: "Ada only" }]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      {createElement(Route.options.component)}
      <Toaster />
    </QueryClientProvider>
  );
  act(() => {
    authClient.$store.notify("$sessionSignal");
  });
  await screen.findByRole("button", { name: "Sign out (Ada)" });
  await screen.findByText("No starred repositories yet");

  return screen.getByRole<HTMLInputElement>("searchbox", { name: "Search" });
}

describe("home library", () => {
  afterEach(() => {
    cleanup();
    session.mockReset();
    sync.mockReset();
    tags.mockReset();
  });

  it("keeps search focused while typing and moves to the results on keyboard submission", async () => {
    const search = await openLibrary();
    search.focus();
    fireEvent.change(search, { target: { value: "docs" } });
    await screen.findByText("No matching repositories");

    expect(document.activeElement).toBe(search);

    if (!search.form) {
      throw new Error("Search needs a keyboard submit action");
    }

    // jsdom has no scrolling implementation.
    Object.defineProperty(
      screen.getByText("0 repositories"),
      "scrollIntoView",
      { value: vi.fn<() => void>() }
    );
    fireEvent.submit(search.form);

    expect(document.activeElement).toBe(screen.getByText("0 repositories"));
    expect(search.value).toBe("docs");
    expect(sync).not.toHaveBeenCalled();
  });

  it("resumes the same search without syncing and removes the sync result on sign-out", async () => {
    const search = await openLibrary();
    fireEvent.change(search, { target: { value: "docs" } });
    session.mockResolvedValueOnce(signedIn("Ada"));
    fireEvent(document, new Event("visibilitychange"));
    const restored = await screen.findByRole<HTMLInputElement>("searchbox");

    expect(restored.value).toBe("docs");
    expect(sync).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sync starred repos" }));
    await screen.findByText("0 starred repos are now up to date.");

    session
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json(null));
    fireEvent.click(screen.getByRole("button", { name: "Sign out (Ada)" }));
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

    fireEvent.click(screen.getByRole("button", { name: "Sign out (Ada)" }));

    await screen.findByRole("button", { name: "Sign in with GitHub" });

    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByText("Sync starred repos")).toBeNull();
    expect(screen.queryByDisplayValue("private")).toBeNull();
  });

  it("hides a restored library until the session is checked and resets private filters on account switch", async () => {
    const search = await openLibrary();
    fireEvent.change(search, { target: { value: "private" } });
    await screen.findByDisplayValue("Ada only");
    const bobTags = createControlledPromise<{ id: string; name: string }[]>();
    tags.mockReturnValue(bobTags);
    const check = createControlledPromise<Response>();
    session.mockReturnValue(check);

    fireEvent(window, new PageTransitionEvent("pagehide", { persisted: true }));
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));

    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out (Ada)" })).toBeNull();

    check.resolve(signedIn("Bob"));
    await screen.findByRole("button", { name: "Sign out (Bob)" });

    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("");
    expect(screen.queryByDisplayValue("Ada only")).toBeNull();

    bobTags.resolve([{ id: "2", name: "Bob only" }]);
    await screen.findByDisplayValue("Bob only");

    expect(sync).not.toHaveBeenCalled();
  });

  it("keeps an unverified library private after a failed return and lets the user retry", async () => {
    await openLibrary();
    session.mockRejectedValue(new Error("Connection lost"));
    fireEvent(document, new Event("visibilitychange"));

    await screen.findByRole("alert");

    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out (Ada)" })).toBeNull();

    session.mockResolvedValueOnce(Response.json(null));
    fireEvent.click(
      screen.getByRole("button", { name: "Retry session check" })
    );

    await screen.findByRole("button", { name: "Sign in with GitHub" });

    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });
});
