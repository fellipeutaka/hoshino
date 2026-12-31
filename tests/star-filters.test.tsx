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
      <OwnerFilter onValueChange={setOwner} options={["acme"]} value={owner} />
      <LanguageFilter
        onValueChange={setLanguages}
        options={["C++", "TypeScript"]}
        value={languages}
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

    fireEvent.click(screen.getByRole("button", { name: "Owner" }));

    const option = screen.getByRole("button", { name: "acme" });

    expect(option.querySelector("img")?.src).toContain("github.com/acme.png");

    fireEvent.click(option);

    const activeTrigger = screen.getByRole("button", { name: "Owner: acme" });

    expect(activeTrigger).toBeTruthy();

    fireEvent.click(activeTrigger);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(screen.getByRole("button", { name: "Owner" })).toBeTruthy();
  });

  it("shows the language icon on the option and updates the active count badge", () => {
    render(<Filters />);

    fireEvent.click(screen.getByRole("button", { name: "Language" }));

    const option = screen.getByRole("button", { name: "C++" });

    expect(option.querySelector("img")).toBeTruthy();

    fireEvent.click(option);

    expect(screen.getByRole("button", { name: "Language (1)" })).toBeTruthy();
  });
});
