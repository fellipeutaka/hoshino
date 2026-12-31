// @vitest-environment jsdom

import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderHome, request } from "./render-home.tsx";

function footerSourceLink() {
  const footer = screen.getByRole("contentinfo");

  const link = within(footer).getByRole("link", {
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

function expectFooterLinks() {
  expect(document.activeElement).toBe(footerSourceLink());

  const footer = screen.getByRole("contentinfo");
  const link = within(footer).getByRole("link", { name: "Privacy policy" });

  expect(link.getAttribute("href")).toBe("/privacy");
}

describe("home route header and footer", () => {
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

    footerSourceLink().focus();

    expect(screen.getByRole("status").textContent).toMatch(
      /checking your session/iu
    );

    expectNoSignInPrompt();

    expect(screen.queryByRole("searchbox")).toBeNull();

    expectFooterLinks();

    const accountMenu = await screen.findByRole("button", {
      name: "Account menu (Ada)",
    });

    expect(screen.getByRole("searchbox", { name: "Search" })).toBeDefined();

    expectNoSignInPrompt();

    expectFooterLinks();

    fireEvent.click(accountMenu);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    await screen.findByRole("button", { name: "Sign in with GitHub" });

    footerSourceLink().focus();
    expectFooterLinks();
  });
});
