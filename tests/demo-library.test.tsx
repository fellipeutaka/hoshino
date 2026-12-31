// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SignedOutHome } from "#/features/auth/components/signed-out-home.tsx";
import { DemoLibrary } from "#/features/stars/components/demo-library.tsx";

function openDemo() {
  render(<SignedOutHome Demo={DemoLibrary} />);
  fireEvent.click(screen.getByRole("button", { name: "Try the demo" }));
}

function repositoryNames() {
  return within(screen.getByRole("list", { name: "Demo repositories" }))
    .getAllByRole("link")
    .map((link) => link.textContent);
}

const filterTriggerPatterns = {
  owner: /^Owner/u,
  language: /^Language/u,
  tag: /^Tags/u,
} as const;

function choose(filter: keyof typeof filterTriggerPatterns, name: string) {
  const trigger = screen.getByRole("button", {
    name: filterTriggerPatterns[filter],
  });

  if (trigger.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(trigger);
  }

  fireEvent.click(screen.getByRole("button", { name }));

  if (trigger.getAttribute("aria-expanded") === "true") {
    fireEvent.click(trigger);
  }
}

function attribute(name: string, option: string) {
  const trigger = screen.getByRole("button", { name: /^Attributes/u });

  if (trigger.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(trigger);
  }

  const group = screen.getByRole("radiogroup", { name });
  fireEvent.click(within(group).getByRole("radio", { name: option }));
}

describe("demo library", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows the public snapshot with its source and read-only example tags", () => {
    openDemo();

    expect(
      screen.getByText(/public repositories.*GitHub.*December 28, 2026/iu)
    ).toBeDefined();
    expect(screen.getByText(/example tags/iu)).toBeDefined();

    const deno = screen.getByRole("link", { name: "denoland/deno" });

    expect(deno.getAttribute("href")).toBe("https://github.com/denoland/deno");
    expect(deno.closest("li")?.textContent).toMatch(/Rust.*Try next/u);
    expect(
      screen.queryByRole("button", { name: /Sync|Export|Add tag|Edit tags/iu })
    ).toBeNull();
  });

  it("searches names and descriptions literally without matching the owner", () => {
    openDemo();
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "  DENO  " } });

    expect(repositoryNames()).toStrictEqual([
      "denoland/deno",
      "denoland/std",
      "denoland/deno_lint",
      "denoland/dotland",
    ]);

    fireEvent.change(search, { target: { value: "_" } });

    expect(repositoryNames()).toStrictEqual(["denoland/deno_lint"]);

    fireEvent.change(search, { target: { value: "denoland" } });

    expect(screen.getByText("No matching repositories")).toBeDefined();
  });

  it("combines owner, multiple languages, attributes, tags and search", () => {
    openDemo();
    choose("language", "Rust");

    expect(repositoryNames()).toStrictEqual([
      "denoland/deno",
      "denoland/deno_lint",
      "rust-lang/rust",
    ]);

    choose("language", "TypeScript");
    choose("owner", "denoland");

    expect(repositoryNames()).toStrictEqual([
      "denoland/deno",
      "denoland/std",
      "denoland/deno_lint",
      "denoland/dotland",
    ]);

    attribute("Archived", "Exclude");

    expect(repositoryNames()).toStrictEqual([
      "denoland/deno",
      "denoland/std",
      "denoland/deno_lint",
    ]);

    choose("tag", "Try next");

    expect(repositoryNames()).toStrictEqual(["denoland/deno", "denoland/std"]);

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "library" },
    });

    expect(repositoryNames()).toStrictEqual(["denoland/std"]);
  });

  it("keeps a tag or untagged selection local and discards it on exit", () => {
    openDemo();
    choose("owner", "denoland");
    choose("tag", "Try next");
    choose("tag", "Untagged");

    expect(repositoryNames()).toStrictEqual([
      "denoland/deno",
      "denoland/std",
      "denoland/dotland",
    ]);
    expect(document.querySelector('img[src^="https://github.com"]')).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Leave demo" }));
    fireEvent.click(screen.getByRole("button", { name: "Try the demo" }));

    expect(repositoryNames()).toHaveLength(9);
  });

  it("clears a combination with no results and returns focus to search", () => {
    openDemo();
    const search = screen.getByRole<HTMLInputElement>("searchbox");
    fireEvent.change(search, { target: { value: "deno" } });
    choose("owner", "denoland");
    choose("language", "Rust");
    choose("tag", "Try next");
    attribute("Private", "Only");

    expect(screen.getByText("No matching repositories")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(document.activeElement).toBe(search);
    expect(search.value).toBe("");
    expect(repositoryNames()).toHaveLength(9);
  });

  it("moves focus to the result count on keyboard search and clears a matching filter", () => {
    openDemo();
    const search = screen.getByRole<HTMLInputElement>("searchbox");
    search.focus();
    fireEvent.change(search, { target: { value: "runtime" } });
    const result = screen.getByText("1 repository");

    // jsdom has no scrolling implementation.
    Object.defineProperty(result, "scrollIntoView", {
      value: vi.fn<() => void>(),
    });

    if (!search.form) {
      throw new Error("Search needs a keyboard submit action");
    }

    fireEvent.submit(search.form);

    expect(document.activeElement).toBe(result);

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(document.activeElement).toBe(search);
    expect(repositoryNames()).toHaveLength(9);
  });

  it("filters the public snapshot by visibility and combines it with other filters", () => {
    openDemo();
    attribute("Public", "Only");
    attribute("Internal", "Exclude");
    attribute("Private", "Exclude");

    expect(repositoryNames()).toHaveLength(9);

    choose("language", "Python");

    expect(repositoryNames()).toStrictEqual(["python/cpython"]);

    attribute("Public", "Exclude");

    expect(screen.getByText("No matching repositories")).toBeDefined();
  });

  it("treats source and fork as complements and combines attribute choices", () => {
    openDemo();
    attribute("Source", "Exclude");

    expect(repositoryNames()).toStrictEqual(["rust-lang/llvm-project"]);

    attribute("Fork", "Exclude");

    expect(screen.getByText("No matching repositories")).toBeDefined();

    attribute("Source", "Only");
    attribute("Template", "Only");

    expect(repositoryNames()).toStrictEqual(["actions/typescript-action"]);
  });

  it("omits unknown sponsorship from both Only and Exclude and explains the missing fact", () => {
    openDemo();

    expect(repositoryNames()).toContain("python/cpython");

    attribute("Sponsorable", "Only");

    expect(repositoryNames()).toStrictEqual([
      "denoland/deno",
      "rust-lang/rust",
    ]);

    attribute("Sponsorable", "Exclude");

    expect(repositoryNames()).not.toContain("python/cpython");
    expect(repositoryNames()).toContain("denoland/std");
    expect(
      screen.getByText(/sponsorship.*unknown.*python\/cpython/iu)
    ).toBeDefined();
  });
});
