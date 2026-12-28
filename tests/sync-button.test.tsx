// @vitest-environment jsdom

import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "#/components/ui/toast.tsx";
import { SyncButton } from "#/features/stars/components/sync-button.tsx";
import type { client } from "#/lib/orpc.ts";

const request = vi.fn<typeof globalThis.fetch>();

function renderSyncButton() {
  const link = new RPCLink({ url: "http://localhost/api/rpc", fetch: request });
  const orpc = createTanstackQueryUtils(createORPCClient<typeof client>(link));
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <SyncButton options={orpc.stars.sync.mutationOptions()} />
      <Toaster />
    </QueryClientProvider>
  );
  return screen.getByRole("button", { name: "Sync starred repos" });
}

function rateLimit(data: { retryAt?: string }) {
  return Response.json(
    {
      json: {
        code: "GITHUB_RATE_LIMITED",
        message: "GitHub API rate limit exceeded",
        status: 429,
        defined: true,
        data,
      },
    },
    { status: 429 }
  );
}

describe("manual sync feedback", () => {
  afterEach(() => {
    cleanup();
    request.mockReset();
  });

  it("shows the local retry time and leaves sync available for a manual retry", async () => {
    const retryAt = new Date(2099, 0, 2, 15, 4, 5).toISOString();
    request.mockResolvedValueOnce(rateLimit({ retryAt }));
    const button = renderSyncButton();
    fireEvent.click(button);

    await expect(
      screen.findByText("GitHub rate limit reached.")
    ).resolves.toBeTruthy();
    expect(
      screen.getByText(/Try syncing again after .*2099.*(?:15|3):04:05/iu)
    ).toBeTruthy();
    expect(button.hasAttribute("disabled")).toBeFalsy();
    expect(request).toHaveBeenCalledOnce();
  });

  it.each([{}, { retryAt: "2000-01-01T00:00:00Z" }, { retryAt: "invalid" }])(
    "suggests trying again later when no future time is available %j",
    async (data) => {
      request.mockResolvedValueOnce(rateLimit(data));
      fireEvent.click(renderSyncButton());
      await expect(
        screen.findByText("Your library is unchanged. Try syncing again later.")
      ).resolves.toBeTruthy();
      expect(screen.getByText("GitHub rate limit reached.")).toBeTruthy();
    }
  );

  it("warns about unrefreshed attributes when sponsorship enrichment leaves a partial sync", async () => {
    request.mockResolvedValueOnce(
      Response.json({ json: { count: 501, partial: true } })
    );
    fireEvent.click(renderSyncButton());

    await expect(
      screen.findByText("Sync completed with warnings.")
    ).resolves.toBeTruthy();
    expect(
      screen.getByText(
        /501 starred repos.*Some repository attributes could not be refreshed/u
      )
    ).toBeTruthy();
    expect(screen.queryByText("GitHub rate limit reached.")).toBeNull();
  });
});
