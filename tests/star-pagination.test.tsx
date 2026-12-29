// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StarPagination } from "#/features/stars/components/star-pagination.tsx";

function clickNavigation() {
  for (const button of screen.getAllByRole("button", { name: / page$/u })) {
    fireEvent.click(button);
  }
}

describe("repository pagination", () => {
  afterEach(() => {
    cleanup();
  });

  it("supports a direct page jump and rejects unavailable pages", () => {
    const onPageChange = vi.fn<(page: number) => void>();
    render(
      <StarPagination page={2} pageCount={400} onPageChange={onPageChange} />
    );

    const input = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: "Go to page",
    });

    if (!input.form) {
      throw new Error("Page jump requires a form");
    }

    fireEvent.change(input, { target: { value: "401" } });
    fireEvent.submit(input.form);
    fireEvent.change(input, { target: { value: "137" } });
    fireEvent.submit(input.form);

    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(137);
  });

  it("preserves the destination when the numeric keyboard closes and submits it by touch", () => {
    const onPageChange = vi.fn<(page: number) => void>();
    render(
      <StarPagination page={2} pageCount={400} onPageChange={onPageChange} />
    );

    const input = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: "Go to page",
    });

    input.focus();
    fireEvent.change(input, { target: { value: "137" } });
    input.blur();

    expect(input.value).toBe("137");
    expect(onPageChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Go" }));

    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(137);
  });

  it("only enables navigation to available pages", () => {
    const onPageChange = vi.fn<(page: number) => void>();

    const { rerender } = render(
      <StarPagination page={1} pageCount={3} onPageChange={onPageChange} />
    );

    clickNavigation();

    expect(onPageChange.mock.calls).toStrictEqual([[2], [3]]);

    onPageChange.mockClear();
    rerender(
      <StarPagination page={3} pageCount={3} onPageChange={onPageChange} />
    );
    clickNavigation();

    expect(onPageChange.mock.calls).toStrictEqual([[1], [2]]);
  });
});
