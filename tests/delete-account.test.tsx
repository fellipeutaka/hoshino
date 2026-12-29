// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createControlledPromise } from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "#/components/ui/toast.tsx";
import { AuthButton } from "#/features/auth/components/auth-button.tsx";
import { DeleteAccount } from "#/features/auth/components/delete-account.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import { authClient } from "#/lib/auth-client.ts";

import { cleanSessionStore } from "./fixtures/clean-session.ts";

const { request, session } = vi.hoisted(() => {
  const deletion = vi.fn<typeof globalThis.fetch>();
  const getSession = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);

      return url.endsWith("/get-session")
        ? await getSession(input, options)
        : await deletion(input, options);
    }
  );

  return { request: deletion, session: getSession };
});

function Account() {
  const { user, sessionId } = useSession();

  return user && sessionId ? (
    <DeleteAccount name={user.name} sessionId={sessionId} />
  ) : (
    <AuthButton />
  );
}

async function openDialog() {
  const client = new QueryClient();
  session.mockResolvedValueOnce(
    Response.json({
      user: { id: "ada", name: "Ada" },
      session: { id: "ada-session" },
    })
  );
  render(
    <QueryClientProvider client={client}>
      <Account />
      <Toaster />
    </QueryClientProvider>
  );
  act(() => {
    authClient.$store.notify("$sessionSignal");
  });
  const trigger = await screen.findByRole("button", { name: "Delete account" });
  session.mockRejectedValue(new Error("session refresh offline"));
  client.setQueryData(["stars"], ["ada/private"]);
  client.setQueryData(["tags"], ["Later"]);
  fireEvent.click(trigger);

  const dialog = screen.getByRole("alertdialog", {
    name: "Delete your Hoshino account?",
  });

  function confirm() {
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Permanently delete account" })
    );
  }

  return { client, dialog, confirm };
}

describe("account deletion confirmation", () => {
  afterEach(() => {
    cleanup();
    request.mockReset();
    session.mockReset();
  });

  afterAll(cleanSessionStore);

  it("explains what is deleted and how to revoke GitHub access", async () => {
    const { dialog } = await openDialog();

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
    const { client, dialog } = await openDialog();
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
    const { client, confirm } = await openDialog();
    confirm();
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
    const { client, confirm } = await openDialog();
    confirm();

    await expect(screen.findByRole("alert")).resolves.toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Sign in again with GitHub" })
    ).toBeTruthy();
    expect(client.getQueryData(["tags"])).toStrictEqual(["Later"]);
    expect(request).toHaveBeenCalledOnce();
  });

  it("clears the signed-in library when retrying a lost response returns 401", async () => {
    const { client, confirm } = await openDialog();
    request.mockRejectedValueOnce(new Error("response lost"));
    confirm();
    await screen.findByRole("alert");

    request.mockResolvedValueOnce(
      Response.json({ code: "UNAUTHORIZED" }, { status: 401 })
    );
    confirm();

    await waitFor(() => {
      expect(client.getQueryCache().getAll()).toStrictEqual([]);
    });

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Sign in with GitHub" })
    ).toBeTruthy();
    await expect(
      screen.findByText(/Sign in again to check your account/u)
    ).resolves.toBeTruthy();
    expect(screen.queryByText(/account was deleted/u)).toBeNull();
  });

  it("signs out and explains how to retry after session revocation", async () => {
    const { client, confirm } = await openDialog();
    request.mockResolvedValueOnce(
      Response.json({ code: "SIGN_IN_TO_RETRY" }, { status: 503 })
    );
    confirm();

    await expect(
      screen.findByText(/Sign in again to check your account/u)
    ).resolves.toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Sign in with GitHub" })
    ).toBeTruthy();
    expect(client.getQueryCache().getAll()).toStrictEqual([]);
    expect(screen.queryByText(/account was deleted/u)).toBeNull();
  });

  it("keeps the library visible and offers a retry after a connection failure", async () => {
    request.mockRejectedValueOnce(new Error("connection lost"));
    const { client, confirm } = await openDialog();
    confirm();
    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("could not confirm");
    expect(client.getQueryData(["stars"])).toStrictEqual(["ada/private"]);

    request.mockResolvedValueOnce(Response.json({ success: true }));
    confirm();
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    expect(client.getQueryData(["stars"])).toBeUndefined();
  });
});
