// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { cleanSessionStore } from "./fixtures/clean-session.ts";

describe("session library", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  afterAll(cleanSessionStore);

  it("clears the library on account changes and sign-out", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          user: { id: "ada", name: "Ada" },
          session: { id: "session" },
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          user: { id: "bob", name: "Bob" },
          session: { id: "new-session" },
        })
      )
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json(null));

    vi.stubGlobal("fetch", request);

    // Better Auth captures fetch when creating the client.
    const { useSession } = await import("#/features/auth/hooks/use-session.ts");
    const { authClient } = await import("#/lib/auth-client.ts");
    const queryClient = new QueryClient();

    const { result } = renderHook(useSession, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });

    await waitFor(() => {
      expect(result.current.user?.id).toBe("ada");
    });
    queryClient.setQueryData(["stars"], ["ada/private"]);
    queryClient.setQueryData(["tags"], ["Later"]);

    act(() => {
      authClient.$store.notify("$sessionSignal");
    });
    await waitFor(() => {
      expect(result.current.user?.id).toBe("bob");
      expect(queryClient.getQueryData(["stars"])).toBeUndefined();
      expect(queryClient.getQueryData(["tags"])).toBeUndefined();
    });
    queryClient.setQueryData(["stars"], ["bob/private"]);
    queryClient.setQueryData(["tags"], ["Work"]);

    await act(async () => {
      await authClient.signOut();
    });
    await waitFor(() => {
      expect(result.current.user).toBeUndefined();
      expect(result.current.isPending).toBeFalsy();
      expect(queryClient.getQueryData(["stars"])).toBeUndefined();
      expect(queryClient.getQueryData(["tags"])).toBeUndefined();
    });
  });
});
