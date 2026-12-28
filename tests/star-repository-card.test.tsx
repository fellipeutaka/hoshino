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

const repository: StarRepositoryCardProps = {
  assignedTags: [],
  availableTags: [],
  description: "A repository to organize.",
  fullName: "acme/hoshino",
  githubCreatedAt: new Date("2018-03-12T00:30:00Z"),
  githubRepoId: 42,
  htmlUrl: "https://github.com/acme/hoshino",
  language: "TypeScript",
  onAssign: noop,
  onCreateTag: vi.fn<() => void>(),
  onRemove: noop,
  stargazersCount: 12_345,
  starredAt: new Date("2025-05-25T23:30:00Z"),
};

describe("star repository card", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows the exact star count, primary language and separate GitHub dates", () => {
    render(<StarRepositoryCard {...repository} />);

    expect(
      screen
        .getByRole("link", { name: repository.fullName })
        .getAttribute("href")
    ).toBe(repository.htmlUrl);
    expect(screen.getByText("12,345").textContent).toBe("12,345 stars");
    expect(screen.getByText("TypeScript")).toBeTruthy();
    expect(screen.getByText("Created").textContent).toBe(
      "Created Mar 12, 2018"
    );
    expect(screen.getByText("Starred").textContent).toBe(
      "Starred May 25, 2025"
    );
  });

  it("keeps zero stars visible and omits unavailable metadata before a resync", () => {
    render(
      <StarRepositoryCard
        {...repository}
        description={null}
        githubCreatedAt={null}
        language={null}
        stargazersCount={0}
      />
    );

    expect(screen.getByRole("listitem")).toBeTruthy();
    expect(screen.getByText("0").textContent).toBe("0 stars");
    expect(screen.queryByText("Created")).toBeNull();
    expect(screen.queryByText("TypeScript")).toBeNull();
    expect(screen.getByText("Starred")).toBeTruthy();
  });

  it("exposes assign and remove actions for the repository card", async () => {
    const onAssign = vi.fn<StarRepositoryCardProps["onAssign"]>(noop);
    const onRemove = vi.fn<StarRepositoryCardProps["onRemove"]>(noop);

    render(
      <StarRepositoryCard
        {...repository}
        assignedTags={[{ id: "tag-personal", name: "Personal" }]}
        availableTags={[
          { id: "tag-personal", name: "Personal" },
          { id: "tag-later", name: "Want to try" },
        ]}
        onAssign={onAssign}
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
