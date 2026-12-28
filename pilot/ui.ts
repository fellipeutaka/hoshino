import { clearView, element, render, selection } from "./view.ts";
import type { Library } from "./view.ts";

interface Result {
  message?: string;
  revoked?: boolean;
  partial?: boolean;
}

function notice(data: Result) {
  if (data.message) {
    return data.message;
  }

  if (data.revoked === false) {
    return "Disabled locally. Remote revocation unconfirmed. Review GitHub settings.";
  }

  return data.partial
    ? "Partial sync. Some sponsorship results are unknown."
    : "Done.";
}

function expired(data: Library) {
  if (data.evidenceUntil === 0) {
    return data.stars.some((row) => row.private);
  }

  return (
    !Number.isFinite(data.evidenceUntil) || data.evidenceUntil <= Date.now()
  );
}

export function mountPilot() {
  const status = element("notice");

  if (new URLSearchParams(location.search).has("authorization")) {
    status.textContent =
      "Authorization canceled or unverified. Check your account and permissions before trying again.";
    history.replaceState(null, "", "/");
  }

  const channel = new BroadcastChannel("hoshino-pilot");

  function broadcast(event: "clear" | "reload") {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is already scoped to this origin.
    channel.postMessage(event);
  }

  let generation = 0;
  let expiry: number | undefined;

  function clear() {
    generation += 1;
    window.clearTimeout(expiry);
    clearView();
  }

  async function load(retry = true): Promise<void> {
    if (document.hidden) {
      return;
    }

    generation += 1;
    const request = generation;

    try {
      const response = await fetch(`/library?${selection()}`, {
        cache: "no-store",
      });

      const data = await response.json<Library>();

      if (request !== generation) {
        return;
      }

      if (!response.ok) {
        clear();

        return;
      }

      // The facets describe every visible star, even when no private row matches.
      if (expired(data)) {
        clear();

        if (retry) {
          await load(false);
        }

        return;
      }

      window.clearTimeout(expiry);

      if (data.evidenceUntil) {
        expiry = window.setTimeout(refresh, data.evidenceUntil - Date.now());
      }

      render(data, (id, tags) => {
        void action("tags", { id, tags });
      });
    } catch {
      if (request === generation) {
        clear();
      }
    }
  }

  function refresh() {
    clear();
    void load();
  }

  async function action(name: string, body?: { id: number; tags: string[] }) {
    if (["disable", "logout"].includes(name)) {
      clear();
      broadcast("clear");
    }

    try {
      const response = await fetch(`/${name}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });

      status.textContent = notice(
        response.status === 204 ? {} : await response.json<Result>()
      );
    } catch {
      status.textContent = "Connection interrupted. Check your library.";
    }

    broadcast("reload");

    if (name === "tags") {
      await load();
    } else {
      refresh();
    }
  }

  const events = new AbortController();
  const { signal } = events;

  for (const id of ["logout", "disable", "sync"]) {
    element(id).addEventListener(
      "click",
      () => {
        void action(id);
      },
      { signal }
    );
  }

  for (const id of ["search", "language", "tag"]) {
    element(id).addEventListener(
      "input",
      () => {
        void load();
      },
      { signal }
    );
  }

  function visibility(hidden: boolean) {
    if (hidden) {
      clear();
    } else {
      refresh();
    }
  }

  channel.addEventListener("message", (event) => {
    visibility(event.data === "clear");
  });

  window.addEventListener("pagehide", clear, { signal });
  window.addEventListener("pageshow", refresh, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      visibility(document.hidden);
    },
    { signal }
  );

  return () => {
    events.abort();
    channel.close();
    clear();
  };
}
