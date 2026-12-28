// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { LanguageFilter } from "#/features/stars/components/language-filter.tsx";
import { OwnerFilter } from "#/features/stars/components/owner-filter.tsx";

function Filters() {
  const [owner, setOwner] = useState("");
  const [languages, setLanguages] = useState<string[]>([]);

  return (
    <>
      <OwnerFilter options={["acme"]} value={owner} onValueChange={setOwner} />
      <LanguageFilter
        options={["C++", "TypeScript"]}
        value={languages}
        onValueChange={setLanguages}
      />
    </>
  );
}

describe("star filter options", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps the owner name accessible beside the avatar and clears the selection", () => {
    render(<Filters />);

    const input = screen.getByRole<HTMLInputElement>("combobox", {
      name: "Filter by owner or organization",
    });

    fireEvent.keyDown(input, { key: "ArrowDown" });

    const option = screen.getByRole("option", { name: "acme" });

    expect(option.querySelector("img")?.src).toContain("github.com/acme.png");

    fireEvent.click(option);

    expect(input.value).toBe("acme");

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));

    expect(input.value).toBe("");
  });

  it("shows the language icon on the option and selected chip", () => {
    render(<Filters />);

    const input = screen.getByRole("combobox", {
      name: "Filter by primary language",
    });

    fireEvent.keyDown(input, { key: "ArrowDown" });

    const option = screen.getByRole("option", { name: "C++" });

    expect(option.querySelector("img")).toBeTruthy();

    fireEvent.click(option);

    expect(screen.getByLabelText("C++").querySelector("img")).toBeTruthy();
  });
});
