// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Route } from "#/routes/privacy.tsx";

import { renderRoute } from "./render-route.tsx";

function readPolicy() {
  renderRoute("/privacy", Route);
}

describe("public privacy policy", () => {
  afterEach(cleanup);

  it("shows the privacy policy, effective date and contact without signing in", () => {
    readPolicy();

    expect(
      screen.getByRole("heading", { level: 1, name: "Privacy policy" })
    ).toBeDefined();
    expect(screen.getByText("December 29, 2026").getAttribute("datetime")).toBe(
      "2026-12-29"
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

  it("discloses how long records of agent changes keep deleted information", () => {
    readPolicy();

    expect(
      screen.getByText(/30 days from the change.*revoke.*renamed, deleted/iu)
    ).toBeDefined();
    expect(
      screen.getByText(
        /deletes a tag with your approval.*private and inactive.*restore.*30 days/iu
      )
    ).toBeDefined();
    expect(
      screen.getByText(
        /asks to rename or delete a tag.*never receives the list/iu
      )
    ).toBeDefined();
    expect(screen.getByText(/can stay stored a while longer/iu)).toBeDefined();
    expect(
      screen.getByText(/every record of agent changes immediately/iu)
    ).toBeDefined();
  });

  it("explains the sign-in delay and how to retry an unconfirmed deletion", () => {
    readPolicy();

    expect(screen.getByText(/new sessions.*up to one minute/iu)).toBeDefined();
    expect(
      screen.getByText(/data may remain.*may need to sign in again.*retry/iu)
    ).toBeDefined();
  });

  it("distinguishes the sign-in cookie from temporary records that can outlast deletion", () => {
    readPolicy();

    expect(
      screen.getByText(/verification.*five-minute cookie.*up to 10 minutes/iu)
    ).toBeDefined();
    expect(screen.getByText(/counters.*10 or 60 seconds/iu)).toBeDefined();
    expect(
      screen.getByText(/sync cooldown.*60 seconds by default.*24 hours/iu)
    ).toBeDefined();
    expect(
      screen.getByText(/records can outlast account deletion/iu)
    ).toBeDefined();
  });

  it("explains optional public analytics and what stays private", () => {
    readPolicy();

    expect(
      screen.getByText(/Cloudflare Web Analytics.*off by default/iu)
    ).toBeDefined();
    expect(screen.getByText(/referrer.*load time/iu)).toBeDefined();
    expect(screen.getByText(/no analytics cookies/iu)).toBeDefined();
    expect(
      screen.getByText(/searches.*repository names.*tags/iu)
    ).toBeDefined();
  });

  it("distinguishes Cloudflare recovery windows for library and session data", () => {
    readPolicy();

    expect(screen.getByText(/D1 Time Travel.*7 days/iu)).toBeDefined();
    expect(screen.getByText(/AuthStorage.*30 days/iu)).toBeDefined();
  });
});
