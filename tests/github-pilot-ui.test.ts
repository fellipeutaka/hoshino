// @vitest-environment jsdom

import { fireEvent, screen } from "@testing-library/dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import html from "../pilot/index.html?raw";
import { mountPilot } from "../pilot/ui.ts";

let cleanup: () => void;

const star = {
  id: 1,
  name: "team/public",
  private: false,
  language: "Go",
  starredAt: "2026-12-26T10:00:00Z",
  sponsorable: false,
  tags: [],
};

const library = {
  githubId: 123,
  privateEnabled: true,
  count: 1,
  stars: [star],
  languages: ["Go"],
  tags: [],
  evidenceUntil: 0,
};

const fetcher = vi.fn<typeof fetch>();

function start() {
  document.body.replaceChildren(
    ...new DOMParser().parseFromString(html, "text/html").body.children
  );
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal(
    "BroadcastChannel",
    class extends EventTarget {
      postMessage = vi.fn<() => void>();
      close = vi.fn<() => void>();
    }
  );
  cleanup = mountPilot();
  fireEvent(window, new Event("pageshow"));
}

describe("Local GitHub pilot page", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    fetcher.mockReset();
    document.body.replaceChildren();
  });

  it("discards expired facets before rendering even when search matched only a public row", async () => {
    vi.useFakeTimers();
    const evidenceUntil = Date.now() + 100;

    const stale = {
      ...library,
      evidenceUntil,
      tags: ["private-tag"],
      languages: ["Go", "private-language"],
    };

    fetcher
      .mockResolvedValueOnce(Response.json(library))
      .mockResolvedValueOnce(Response.json(stale))
      .mockResolvedValueOnce(Response.json(stale));
    start();
    await vi.advanceTimersByTimeAsync(0);
    const inserted: string[] = [];

    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.addedNodes) {
          inserted.push(node.textContent ?? "");
        }
      }
    });

    observer.observe(document.body, { subtree: true, childList: true });
    fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "public" },
    });
    vi.setSystemTime(evidenceUntil);
    await vi.advanceTimersByTimeAsync(1000);
    observer.disconnect();

    expect(inserted.join(" ")).not.toMatch(/private-tag|private-language/u);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("clears private rows and filters at expiry and accepts fresh public data without a sync", async () => {
    vi.useFakeTimers();
    fetcher
      .mockResolvedValueOnce(
        Response.json({
          ...library,
          evidenceUntil: Date.now() + 100,
          stars: [
            { ...star, private: true, name: "team/hidden", tags: ["secret"] },
          ],
          tags: ["secret"],
        })
      )
      .mockResolvedValueOnce(Response.json(library));
    start();
    await vi.advanceTimersByTimeAsync(0);

    expect(screen.getByText("team/hidden")).toBeTruthy();

    await vi.advanceTimersByTimeAsync(100);

    expect(screen.queryByText("team/hidden")).toBeNull();
    expect(screen.queryByText("secret")).toBeNull();
    expect(screen.getByText("team/public")).toBeTruthy();
    expect(fetcher.mock.calls.map(([path]) => path)).toStrictEqual([
      "/library?q=",
      "/library?q=",
    ]);
  });

  it("saves one tag per line without splitting commas, and keeps the search and keyboard focus", async () => {
    vi.useFakeTimers();
    const label = `one,${"x".repeat(46)}`;
    let saved: unknown;
    fetcher.mockImplementation(async (input, init) => {
      if (input === "/tags") {
        saved = await new Response(init?.body).json();

        return new Response(null, { status: 204 });
      }

      return Response.json({ ...library, stars: [{ ...star, tags: [label] }] });
    });
    start();
    await vi.advanceTimersByTimeAsync(0);
    const search = screen.getByRole("searchbox");
    fireEvent.input(search, { target: { value: "team" } });
    await vi.advanceTimersByTimeAsync(0);

    const editor = screen.getByRole("textbox", {
      name: /tags for team\/public/iu,
    });

    fireEvent.input(editor, { target: { value: `${label}\nsecond` } });
    const save = screen.getByRole("button", { name: "Save tags" });
    save.focus();
    fireEvent.click(save);
    await vi.advanceTimersByTimeAsync(0);

    expect(saved).toStrictEqual({ id: 1, tags: [label, "second"] });
    expect(search).toHaveProperty("value", "team");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Save tags" })
    );
  });
});
