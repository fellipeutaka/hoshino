// @vitest-environment jsdom

import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createControlledPromise } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "#/components/ui/toast.tsx";
import { SyncButton } from "#/features/stars/components/sync-button.tsx";
import type { client } from "#/lib/orpc.ts";

const request = vi.fn<typeof globalThis.fetch>();

function renderSyncButton() {
  const link = new RPCLink({ url: "http://localhost/api/rpc", fetch: request });
  const orpc = createTanstackQueryUtils(createORPCClient<typeof client>(link));

  // Manual sync must opt out even when other mutations retry by default.
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: 1, retryDelay: 10 } },
  });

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
    vi.useRealTimers();
    request.mockReset();
  });

  it("explains Hoshino's cooldown and waits for a click after it expires", async () => {
    vi.useFakeTimers({ now: new Date(2030, 0, 2, 15, 4, 0) });
    const retryAt = new Date(2030, 0, 2, 15, 4, 30, 250);

    const localTime = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "medium",
    }).format(new Date(2030, 0, 2, 15, 4, 31));

    request
      .mockResolvedValueOnce(
        Response.json(
          {
            json: {
              code: "SYNC_COOLDOWN",
              message: "Manual sync cooldown active",
              status: 429,
              defined: true,
              data: { retryAt: retryAt.toISOString() },
            },
          },
          { status: 429 }
        )
      )
      .mockResolvedValueOnce(
        Response.json({ json: { count: 1, partial: false } })
      );
    const button = renderSyncButton();
    fireEvent.click(button);

    const alert = await vi.waitFor(() => screen.getByRole("alert"));

    expect(alert.textContent).toContain(
      "Hoshino limits how often you can sync."
    );
    expect(alert.textContent).toContain(
      `Your library is unchanged. Try syncing again after ${localTime}.`
    );

    await vi.advanceTimersByTimeAsync(60_000);

    expect(request).toHaveBeenCalledOnce();

    fireEvent.click(button);
    await vi.waitFor(() => screen.getByText("Sync complete."));

    expect(request).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the local retry time and leaves sync available for a manual retry", async () => {
    const retryDate = new Date(2099, 0, 2, 15, 4, 5);

    const localTime = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "medium",
    }).format(retryDate);

    request.mockResolvedValueOnce(
      rateLimit({ retryAt: retryDate.toISOString() })
    );
    const button = renderSyncButton();
    fireEvent.click(button);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("GitHub rate limit reached.");
    expect(alert.textContent).toContain(
      `Your library is unchanged. Try syncing again after ${localTime}.`
    );
    expect(button.hasAttribute("disabled")).toBeFalsy();
    expect(request).toHaveBeenCalledOnce();
  });

  it("clears the rate limit alert as soon as a manual retry starts", async () => {
    const retry = createControlledPromise<Response>();
    request.mockResolvedValueOnce(rateLimit({})).mockReturnValueOnce(retry);
    const button = renderSyncButton();
    fireEvent.click(button);
    await screen.findByRole("alert");

    fireEvent.click(button);
    await screen.findByRole("button", { name: "Syncing…" });

    expect(screen.queryByRole("alert")).toBeNull();

    retry.resolve(Response.json({ json: { count: 501, partial: false } }));
    await screen.findByText("Sync complete.");

    expect(screen.queryByText("GitHub rate limit reached.")).toBeNull();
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
