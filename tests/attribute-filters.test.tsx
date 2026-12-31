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
        defaultOpen
        onValueChange={vi.fn<() => void>(() => {})}
        value={{}}
      />
    );

    expect(screen.getAllByRole("radio")).toHaveLength(27);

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

    render(
      <AttributeFilters defaultOpen onValueChange={onValueChange} value={{}} />
    );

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

  it.each([
    { name: "Public", key: "isPublic" },
    { name: "Private", key: "isPrivate" },
    { name: "Internal", key: "isInternal" },
  ])(
    "filters by $name visibility and keeps other selections",
    ({ name, key }) => {
      const onValueChange = vi.fn<(value: RepositoryAttributeFilters) => void>(
        () => {}
      );

      render(
        <AttributeFilters
          defaultOpen
          onValueChange={onValueChange}
          value={{ isFork: false }}
        />
      );
      const group = within(screen.getByRole("radiogroup", { name }));
      fireEvent.click(group.getByRole("radio", { name: "Only" }));
      fireEvent.click(group.getByRole("radio", { name: "Exclude" }));

      expect(onValueChange.mock.calls).toStrictEqual([
        [{ isFork: false, [key]: true }],
        [{ isFork: false, [key]: false }],
      ]);
    }
  );

  it("explains that visibility comes from the snapshot and how unknown values behave", () => {
    render(
      <AttributeFilters
        defaultOpen
        onValueChange={vi.fn<() => void>(() => {})}
        value={{}}
      />
    );

    expect(
      screen.getByText(
        /visibility.*stored snapshot.*changed on GitHub.*unknown.*neither Only nor Exclude/iu
      )
    ).toBeDefined();
  });
});
