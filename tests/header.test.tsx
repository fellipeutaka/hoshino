// @vitest-environment jsdom

import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderHome, request } from "./render-home.tsx";

function sourceLink() {
  const link = screen.getByRole("link", {
    name: "Hoshino source repository on GitHub",
  });

  expect(link.getAttribute("href")).toBe(
    "https://github.com/fellipeutaka/hoshino"
  );

  return link;
}

function expectNoSignInPrompt() {
  expect(
    screen.queryByRole("button", { name: "Sign in with GitHub" })
  ).toBeNull();
  expect(
    screen.queryByRole("heading", { name: "Find the project you starred" })
  ).toBeNull();
}

function expectHeaderLinks() {
  expect(document.activeElement).toBe(sourceLink());

  const link = screen.getByRole("link", { name: "Privacy policy" });

  expect(link.closest("header")).not.toBeNull();
  expect(link.getAttribute("href")).toBe("/privacy");
}

describe("home route header", () => {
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

    const client = new QueryClient({
      defaultOptions: { queries: { enabled: false } },
    });

    renderHome(client);

    sourceLink().focus();

    expect(screen.getByRole("status").textContent).toMatch(
      /checking your session/iu
    );

    expectNoSignInPrompt();

    expect(screen.queryByRole("searchbox")).toBeNull();

    expectHeaderLinks();

    const signOut = await screen.findByRole("button", {
      name: "Sign out (Ada)",
    });

    expect(screen.getByRole("searchbox", { name: "Search" })).toBeDefined();

    expectNoSignInPrompt();

    expectHeaderLinks();

    fireEvent.click(signOut);

    await screen.findByRole("button", { name: "Sign in with GitHub" });

    expectHeaderLinks();
  });
});
