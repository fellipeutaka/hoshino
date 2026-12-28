// @vitest-environment jsdom

import { createControlledPromise } from "@tanstack/react-router";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderHome, request } from "./render-home.tsx";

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

  renderHome();

  const signIn = await screen.findByRole("button", {
    name: "Sign in with GitHub",
  });

  expect(
    requestPaths().filter((path) => path !== "/api/auth/get-session")
  ).toStrictEqual([]);

  return signIn;
}

describe("signed-out home", () => {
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

  it("keeps keyboard focus and sign-in available while rechecking an anonymous session", async () => {
    const signIn = await visitHome();
    const fullSize = screen.getByRole("link", { name: /full.size/iu });
    fullSize.focus();

    function expectFocusAndSignIn() {
      expect(document.activeElement).toBe(fullSize);
      expect(screen.getByRole("button", { name: "Sign in with GitHub" })).toBe(
        signIn
      );
    }

    const refresh = createControlledPromise<Response>();
    request.mockClear().mockReturnValueOnce(refresh);
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => {
      expect(requestPaths()).toStrictEqual(["/api/auth/get-session"]);
    });
    expectFocusAndSignIn();

    await act(async () => {
      refresh.resolve(Response.json(null));
      await refresh;
    });

    expectFocusAndSignIn();

    expect(requestPaths()).toStrictEqual(["/api/auth/get-session"]);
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
