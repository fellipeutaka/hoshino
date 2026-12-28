// @vitest-environment jsdom

import {
  createRouter,
  createRootRoute,
  createMemoryHistory,
  RouterContextProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { Route } from "#/routes/privacy.tsx";

function readPolicy() {
  if (!Route.options.component) {
    throw new Error("Missing privacy route component");
  }

  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/privacy"] }),
  });

  render(
    <RouterContextProvider router={router}>
      {createElement(Route.options.component)}
    </RouterContextProvider>
  );
}

describe("public privacy policy", () => {
  afterEach(cleanup);

  it("shows the privacy policy, effective date and contact without signing in", () => {
    readPolicy();

    expect(
      screen.getByRole("heading", { level: 1, name: "Privacy policy" })
    ).toBeDefined();
    expect(screen.getByText("December 28, 2026").getAttribute("datetime")).toBe(
      "2026-12-28"
    );
    expect(
      screen
        .getByRole("link", { name: "fellipeutaka@gmail.com" })
        .getAttribute("href")
    ).toBe("mailto:fellipeutaka@gmail.com");
  });

  it("discloses the GitHub permissions requested at sign-in, including write access", () => {
    readPolicy();

    for (const scope of ["read:user", "user:email", "repo"]) {
      expect(screen.getByText(scope)).toBeDefined();
    }

    expect(screen.getByText(/read and write/iu)).toBeDefined();
  });

  it("explains how to export or delete a library and where to revoke GitHub access", () => {
    readPolicy();

    expect(screen.getByText("Export library (JSON)")).toBeDefined();
    expect(screen.getByText("Delete account")).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "GitHub’s authorized OAuth apps" })
        .getAttribute("href")
    ).toBe("https://github.com/settings/applications");
  });

  it("distinguishes Cloudflare recovery windows for library and session data", () => {
    readPolicy();

    expect(screen.getByText(/D1 Time Travel.*7 days/iu)).toBeDefined();
    expect(screen.getByText(/AuthStorage.*30 days/iu)).toBeDefined();
  });
});
