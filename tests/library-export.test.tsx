// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LibraryExport } from "#/features/stars/components/library-export.tsx";

describe("library export", () => {
  afterEach(cleanup);

  it("offers the full JSON download with a visible privacy warning", () => {
    render(<LibraryExport />);

    const link = screen.getByRole("link", {
      name: "Export library (JSON)",
      description: /private repository details and your tags/iu,
    });

    expect(link.getAttribute("href")).toBe("/api/library/export");
    expect(link.hasAttribute("download")).toBeTruthy();
    expect(
      screen.getByText(/private repository details and your tags/iu)
    ).toBeTruthy();
  });
});
