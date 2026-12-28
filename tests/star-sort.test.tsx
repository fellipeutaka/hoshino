// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StarSort } from "#/features/stars/components/star-sort.tsx";
import type { StarSortValue } from "#/features/stars/schemas.ts";

describe("repository sorting", () => {
  afterEach(() => {
    cleanup();
  });

  it.each([
    ["Most stars", "stars-desc"],
    ["Fewest stars", "stars-asc"],
    ["Newest on GitHub", "created-desc"],
    ["Oldest on GitHub", "created-asc"],
  ])("maps %s to its sorting order", (label, sort) => {
    const onChange = vi.fn<(value: StarSortValue) => void>();
    render(<StarSort value="starred" onValueChange={onChange} />);

    const trigger = screen.getByRole("combobox", { name: "Sort by" });

    expect(trigger.textContent).toBe("Recently starred");

    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const option = screen.getByRole("option", { name: label });

    fireEvent.pointerDown(option);
    fireEvent.click(option);

    expect(onChange).toHaveBeenCalledWith(sort);
  });
});
