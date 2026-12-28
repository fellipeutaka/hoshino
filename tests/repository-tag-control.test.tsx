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

    fireEvent.change(
      screen.getByRole("combobox", { name: "Add tag to acme/hoshino" }),
      { target: { value: "tag-personal" } }
    );

    await waitFor(() => {
      expect(onAssign).toHaveBeenCalledWith("tag-personal");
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

  it("explains when no tags are available yet", () => {
    renderControl({ availableTags: [] });

    expect(screen.getByText("None assigned")).toBeTruthy();
    expect(
      screen.getByRole("option", { name: "Create a tag above first" })
    ).toBeTruthy();
  });

  it("shows assignment errors", () => {
    renderControl({ error: new Error("Tag assignment failed") });

    expect(screen.getByRole("alert").textContent).toContain(
      "Tag assignment failed"
    );
  });
});
