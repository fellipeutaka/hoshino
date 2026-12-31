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

    fireEvent.click(screen.getByRole("button", { name: "Tags" }));

    expect(screen.getByRole("button", { name: "Personal" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Later" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Untagged" })).toBeTruthy();
  });

  it("reports tag and untagged selections while keeping the selection local", () => {
    const onValueChange = vi.fn<(value: TagFilterValue) => void>(() => {});

    render(<ControlledTagFilter onValueChange={onValueChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Tags" }));

    fireEvent.click(screen.getByRole("button", { name: "Personal" }));

    expect(onValueChange).toHaveBeenLastCalledWith({
      tagIds: ["tag-personal"],
      includeUntagged: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "Untagged" }));

    expect(onValueChange).toHaveBeenLastCalledWith({
      tagIds: ["tag-personal"],
      includeUntagged: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Personal" }));
    fireEvent.click(screen.getByRole("button", { name: "Untagged" }));

    expect(onValueChange).toHaveBeenLastCalledWith(emptyValue);
  });
});
