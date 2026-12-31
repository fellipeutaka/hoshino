// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TagManagement } from "#/features/tags/components/tag-management.tsx";
import type { TagManagementProps } from "#/features/tags/components/tag-management.tsx";

const noopCreate = async () => {
  await Promise.resolve();
};

const noopRename = async () => {
  await Promise.resolve();
};

const noopDelete = async () => {
  await Promise.resolve();
};

describe("tag management panel", () => {
  afterEach(() => {
    cleanup();
  });

  it("starts with no default tags and offers a create action", () => {
    render(
      <TagManagement
        onCreate={vi.fn<TagManagementProps["onCreate"]>(noopCreate)}
        onDelete={vi.fn<TagManagementProps["onDelete"]>(noopDelete)}
        onRename={vi.fn<TagManagementProps["onRename"]>(noopRename)}
        tags={[]}
      />
    );

    expect(
      screen.getByText("No tags yet. Create your first tag.")
    ).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "New tag" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add tag" })).toBeTruthy();
  });

  it("creates, filters, renames, and confirms deletion of tags", async () => {
    const onCreate = vi.fn<TagManagementProps["onCreate"]>(noopCreate);
    const onRename = vi.fn<TagManagementProps["onRename"]>(noopRename);
    const onDelete = vi.fn<TagManagementProps["onDelete"]>(noopDelete);

    render(
      <TagManagement
        onCreate={onCreate}
        onDelete={onDelete}
        onRename={onRename}
        tags={[
          { id: "tag-1", name: "Personal" },
          { id: "tag-2", name: "Work" },
        ]}
      />
    );

    fireEvent.change(screen.getByRole("textbox", { name: "New tag" }), {
      target: { value: "Want to try" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith("Want to try");
    });

    fireEvent.change(screen.getByRole("textbox", { name: "Filter tags" }), {
      target: { value: "pers" },
    });

    expect(screen.queryByText("Work")).toBeNull();
    expect(screen.getByText("Personal")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Rename Personal" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rename Personal" }), {
      target: { value: "In Progress" },
    });
    fireEvent.click(
      within(screen.getByRole("listitem")).getByRole("button", {
        name: "Save",
      })
    );

    await waitFor(() => {
      expect(onRename).toHaveBeenCalledWith("tag-1", "In Progress");
    });

    fireEvent.click(screen.getByRole("button", { name: "Delete Personal" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith("tag-1");
    });
  });

  it("shows a clear validation error when a tag action fails", async () => {
    const onCreate = vi.fn<TagManagementProps["onCreate"]>(async () => {
      await Promise.resolve();
      throw new Error("Tag names cannot be empty.");
    });

    render(
      <TagManagement
        onCreate={onCreate}
        onDelete={vi.fn<TagManagementProps["onDelete"]>(noopDelete)}
        onRename={vi.fn<TagManagementProps["onRename"]>(noopRename)}
        tags={[]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });

    expect(screen.getByText("Tag names cannot be empty.")).toBeTruthy();
  });
});
