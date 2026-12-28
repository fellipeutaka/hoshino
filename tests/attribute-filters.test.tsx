// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AttributeFilters } from "#/features/stars/components/attribute-filters.tsx";
import type { RepositoryAttributeFilters } from "#/features/stars/schemas.ts";

describe("repository attribute controls", () => {
  afterEach(() => {
    cleanup();
  });

  it("starts every repository attribute at Any", () => {
    render(
      <AttributeFilters
        onValueChange={vi.fn<() => void>(() => {})}
        value={{}}
      />
    );

    expect(screen.getAllByRole("radio")).toHaveLength(21);

    const privateGroup = screen.getByRole("radiogroup", { name: "Private" });

    expect(
      within(privateGroup)
        .getByRole("radio", { name: "Any" })
        .getAttribute("aria-checked")
    ).toBe("true");
  });

  it("maps Only and Exclude choices to boolean filters", () => {
    const onValueChange = vi.fn<(value: RepositoryAttributeFilters) => void>(
      () => {}
    );

    render(<AttributeFilters onValueChange={onValueChange} value={{}} />);

    fireEvent.click(
      within(screen.getByRole("radiogroup", { name: "Private" })).getByRole(
        "radio",
        { name: "Only" }
      )
    );
    fireEvent.click(
      within(screen.getByRole("radiogroup", { name: "Source" })).getByRole(
        "radio",
        { name: "Exclude" }
      )
    );

    expect(onValueChange).toHaveBeenNthCalledWith(1, {
      isPrivate: true,
    });
    expect(onValueChange).toHaveBeenNthCalledWith(2, {
      isSource: false,
    });
  });
});
