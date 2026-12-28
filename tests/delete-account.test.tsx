// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createControlledPromise } from "@tanstack/react-router";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DeleteAccount } from "#/features/auth/components/delete-account.tsx";

const request = vi.hoisted(() => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);

  return fetch;
});

function openDialog() {
  const client = new QueryClient();
  client.setQueryData(["stars"], ["ada/private"]);
  client.setQueryData(["tags"], ["Later"]);
  render(
    <QueryClientProvider client={client}>
      <DeleteAccount name="Ada" sessionId="ada-session" />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));

  const dialog = screen.getByRole("alertdialog", {
    name: "Delete your Hoshino account?",
  });

  return { client, dialog };
}

describe("account deletion confirmation", () => {
  afterEach(() => {
    cleanup();
    request.mockReset();
  });

  it("explains what is deleted and how to revoke GitHub access", () => {
    const { dialog } = openDialog();

    expect(dialog.textContent).toContain("Ada");
    expect(dialog.textContent).toContain("permanently");
    expect(dialog.textContent).toContain(
      "GitHub account, repositories and stars"
    );
    expect(dialog.textContent).toContain("empty library");
    expect(within(dialog).getByRole("link").getAttribute("href")).toBe(
      "https://github.com/settings/applications"
    );
  });

  it("focuses Cancel and cancels without sending a request or clearing data", async () => {
    const { client, dialog } = openDialog();
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    await waitFor(() => {
      expect(document.activeElement).toBe(cancel);
    });
    fireEvent.click(cancel);
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    expect(request).not.toHaveBeenCalled();
    expect(client.getQueryData(["tags"])).toStrictEqual(["Later"]);
  });

  it("clears private data only after the confirmed request succeeds", async () => {
    const result = createControlledPromise<Response>();
    request.mockReturnValueOnce(result);
    const { client, dialog } = openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Permanently delete account" })
    );
    await waitFor(() => {
      expect(request).toHaveBeenCalledOnce();
    });

    const [[url, options]] = request.mock.calls;

    expect(url instanceof Request ? url.url : url.toString()).toMatch(
      /delete-account$/u
    );
    expect(options).toMatchObject({
      method: "POST",
      body: JSON.stringify({ sessionId: "ada-session" }),
    });
    expect(client.getQueryData(["stars"])).toStrictEqual(["ada/private"]);

    result.resolve(Response.json({ success: true }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    expect(client.getQueryCache().getAll()).toStrictEqual([]);
  });

  it("offers a fresh sign-in without resubmitting deletion automatically", async () => {
    request.mockResolvedValueOnce(
      Response.json({ code: "FORBIDDEN" }, { status: 403 })
    );
    const { client, dialog } = openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Permanently delete account" })
    );

    await expect(screen.findByRole("alert")).resolves.toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Sign in again with GitHub" })
    ).toBeTruthy();
    expect(client.getQueryData(["tags"])).toStrictEqual(["Later"]);
    expect(request).toHaveBeenCalledOnce();
  });

  it("keeps the library visible and offers a retry after a connection failure", async () => {
    request.mockRejectedValueOnce(new Error("connection lost"));
    const { client, dialog } = openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Permanently delete account" })
    );
    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("could not confirm");
    expect(client.getQueryData(["stars"])).toStrictEqual(["ada/private"]);

    request.mockResolvedValueOnce(Response.json({ success: true }));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Permanently delete account" })
    );
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    expect(client.getQueryData(["stars"])).toBeUndefined();
  });
});
