// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TagFilter } from "#/features/stars/components/tag-filter.tsx";
import { activeTagFilter } from "#/features/stars/lib/tag-filter.ts";
import type { TagFilterValue } from "#/features/stars/lib/tag-filter.ts";
import type { UserTag } from "#/features/tags/schemas.ts";

const tags: UserTag[] = [
  { id: "tag-personal", name: "Personal" },
  { id: "tag-later", name: "Later" },
];

const emptyValue: TagFilterValue = {
  tagIds: [],
  includeUntagged: false,
};

function ControlledTagFilter({
  onValueChange,
}: {
  onValueChange: (value: TagFilterValue) => void;
}) {
  const [value, setValue] = useState(emptyValue);

  return (
    <TagFilter
      onValueChange={(nextValue) => {
        setValue(nextValue);
        onValueChange(nextValue);
      }}
      options={tags}
      value={value}
    />
  );
}

function openTagOptions() {
  const input = screen.getByRole("combobox", { name: "Filter by tag" });
  fireEvent.focus(input);
  fireEvent.keyDown(input, { key: "ArrowDown" });
}

describe("tag filter controls", () => {
  afterEach(() => {
    cleanup();
  });

  it("drops deleted tags while preserving remaining selections and untagged", () => {
    const selection = {
      tagIds: ["tag-personal", "tag-later"],
      includeUntagged: true,
    };

    expect(activeTagFilter(selection, tags.slice(1))).toStrictEqual({
      tagIds: ["tag-later"],
      includeUntagged: true,
    });
    expect(
      activeTagFilter({ tagIds: ["tag-later"], includeUntagged: false }, [])
    ).toStrictEqual(emptyValue);
  });

  it("lists the user's tags and an explicit untagged option", () => {
    render(
      <TagFilter
        onValueChange={vi.fn<() => void>(() => {})}
        options={tags}
        value={emptyValue}
      />
    );

    openTagOptions();

    expect(screen.getByRole("option", { name: "Personal" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Later" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Untagged" })).toBeTruthy();
  });

  it("reports tag and untagged selections while keeping the selection local", () => {
    const onValueChange = vi.fn<(value: TagFilterValue) => void>(() => {});

    render(<ControlledTagFilter onValueChange={onValueChange} />);

    const input = screen.getByRole("combobox", { name: "Filter by tag" });

    const selectOption = (name: string) => {
      if (!screen.queryByRole("option", { name })) {
        fireEvent.focus(input);
        fireEvent.keyDown(input, { key: "ArrowDown" });
      }

      fireEvent.click(screen.getByRole("option", { name }));
    };

    selectOption("Personal");

    expect(onValueChange).toHaveBeenLastCalledWith({
      tagIds: ["tag-personal"],
      includeUntagged: false,
    });

    selectOption("Untagged");

    expect(onValueChange).toHaveBeenLastCalledWith({
      tagIds: ["tag-personal"],
      includeUntagged: true,
    });

    selectOption("Personal");
    selectOption("Untagged");

    expect(onValueChange).toHaveBeenLastCalledWith(emptyValue);
  });
});
