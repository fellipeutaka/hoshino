// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StarRepositoryCard } from "#/features/stars/components/star-repository-card.tsx";
import type { StarRepositoryCardProps } from "#/features/stars/components/star-repository-card.tsx";

const noop = async () => {
  await Promise.resolve();
};

describe("star repository card tag actions", () => {
  afterEach(() => {
    cleanup();
  });

  it("exposes assign and remove actions for the repository card", async () => {
    const onAssign = vi.fn<StarRepositoryCardProps["onAssign"]>(noop);
    const onRemove = vi.fn<StarRepositoryCardProps["onRemove"]>(noop);

    render(
      <StarRepositoryCard
        assignedTags={[{ id: "tag-personal", name: "Personal" }]}
        availableTags={[
          { id: "tag-personal", name: "Personal" },
          { id: "tag-later", name: "Want to try" },
        ]}
        description="A repository to organize."
        fullName="acme/hoshino"
        githubRepoId={42}
        htmlUrl="https://github.com/acme/hoshino"
        onAssign={onAssign}
        onCreateTag={vi.fn<() => void>()}
        onRemove={onRemove}
      />
    );

    const input = screen.getByRole<HTMLInputElement>("combobox", {
      name: "Add tag to acme/hoshino",
    });

    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });

    expect(screen.queryByRole("option", { name: "Personal" })).toBeNull();
    expect(screen.getByRole("option", { name: "Want to try" })).toBeTruthy();

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(onAssign).toHaveBeenCalledWith("tag-later");
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove Personal from acme/hoshino" })
    );
    await waitFor(() => {
      expect(onRemove).toHaveBeenCalledWith("tag-personal");
    });
  });
});
