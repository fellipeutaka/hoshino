// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RepositoryTagControl } from "#/features/stars/components/repository-tag-control.tsx";
import type { RepositoryTagControlProps } from "#/features/stars/components/repository-tag-control.tsx";

const noop = async () => {
  await Promise.resolve();
};

function renderControl(overrides: Partial<RepositoryTagControlProps> = {}) {
  const props: RepositoryTagControlProps = {
    assignedTags: [],
    availableTags: [
      { id: "tag-personal", name: "Personal" },
      { id: "tag-later", name: "Want to try" },
    ],
    onCreateTag: vi.fn<() => void>(),
    onAssign: vi.fn<RepositoryTagControlProps["onAssign"]>(noop),
    onRemove: vi.fn<RepositoryTagControlProps["onRemove"]>(noop),
    githubRepoId: 42,
    repositoryName: "acme/hoshino",
    ...overrides,
  };

  return { ...render(<RepositoryTagControl {...props} />), props };
}

describe("repository tag controls", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders several assigned tags as removable chips", () => {
    renderControl({
      assignedTags: [
        { id: "tag-personal", name: "Personal" },
        { id: "tag-later", name: "Want to try" },
      ],
    });

    expect(screen.getByText("Personal")).toBeTruthy();
    expect(screen.getByText("Want to try")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Remove Personal from acme/hoshino" })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Remove Want to try from acme/hoshino",
      })
    ).toBeTruthy();
  });

  it("assigns an available tag from the repository control", async () => {
    const onAssign = vi.fn<RepositoryTagControlProps["onAssign"]>(noop);
    renderControl({ onAssign });

    const input = screen.getByRole<HTMLInputElement>("combobox", {
      name: "Add tag to acme/hoshino",
    });

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.input(input, { target: { value: "pers" } });

    expect(screen.queryByRole("option", { name: "Want to try" })).toBeNull();

    fireEvent.click(screen.getByRole("option", { name: "Personal" }));

    await waitFor(() => {
      expect(onAssign).toHaveBeenCalledWith("tag-personal");
      expect(input.value).toBe("");
    });
  });

  it("removes an assigned tag without affecting the other chips", async () => {
    const onRemove = vi.fn<RepositoryTagControlProps["onRemove"]>(noop);
    renderControl({
      assignedTags: [
        { id: "tag-personal", name: "Personal" },
        { id: "tag-later", name: "Want to try" },
      ],
      onRemove,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove Personal from acme/hoshino" })
    );

    await waitFor(() => {
      expect(onRemove).toHaveBeenCalledWith("tag-personal");
    });

    expect(screen.getByText("Want to try")).toBeTruthy();
  });

  it("takes the user to tag creation when no tags exist", () => {
    const { props } = renderControl({ availableTags: [] });

    expect(screen.getByText("None assigned")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Create your first tag" })
    );

    expect(props.onCreateTag).toHaveBeenCalledOnce();
  });

  it("disables assignment when all tags are already assigned", () => {
    const tags = [{ id: "tag-personal", name: "Personal" }];
    renderControl({ availableTags: tags, assignedTags: tags });

    expect(
      screen.getByPlaceholderText<HTMLInputElement>("All tags assigned")
        .disabled
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Create your first tag" })
    ).toBeNull();
  });

  it("shows assignment errors", () => {
    renderControl({ error: new Error("Tag assignment failed") });

    expect(screen.getByRole("alert").textContent).toContain(
      "Tag assignment failed"
    );
  });
});
