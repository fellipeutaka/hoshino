import { z } from "zod";

import type { Purpose } from "./github.ts";
import { api, requireAppUser, verifyScopes } from "./github.ts";
import { pages, sponsors } from "./pages.ts";
import type { Get } from "./pages.ts";

interface Comparison {
  githubId: number;
  token: string;
  fixtures: readonly number[];
  mode: Purpose | "app";
}

const profile = z.object({
  id: z.int().positive(),
  login: z.string().regex(/^[\w-]+$/u),
});

const stars = z.array(
  z.object({
    repo: z.object({
      id: z.int().positive(),
      node_id: z.string(),
      private: z.boolean(),
      visibility: z.string().optional(),
    }),
    starred_at: z.iso.datetime(),
  })
);

async function compareRoute(
  get: Get,
  path: string,
  { fixtures, mode }: Comparison
) {
  let count = 0;
  const wanted = new Set(fixtures);
  const found = new Map<number, string>();
  const accepted = new Map<number, string>();

  for await (const response of pages(get, path)) {
    if (!response.ok) {
      return { report: { error: response.status } };
    }

    const page = stars.parse(await response.json());
    count += 1;

    for (const { repo } of page) {
      if (!wanted.has(repo.id)) {
        continue;
      }

      if (repo.visibility === "public" && !repo.private) {
        found.set(repo.id, "public");
        accepted.set(repo.id, repo.node_id);
      } else if (
        mode !== "public" &&
        repo.visibility === "private" &&
        repo.private
      ) {
        found.set(repo.id, "private");
        accepted.set(repo.id, repo.node_id);
      } else {
        found.set(repo.id, "excluded");
      }
    }
  }

  return {
    accepted,
    report: {
      pages: count,
      fixtures: fixtures.map((id) => found.get(id) ?? "absent"),
    },
  };
}

// Server-side development measurement only. Fixture order identifies results without disclosing IDs.
export async function compareStarCoverage(comparison: Comparison) {
  const { githubId, token, fixtures, mode } = comparison;

  if (mode === "app") {
    requireAppUser(token);
  }

  const request: Get = async (path, init) => await api(token, path, init);

  const user = await request("/user", {
    headers: { accept: "application/vnd.github+json" },
  });

  if (!user.ok) {
    throw new Error("GitHub request failed");
  }

  const { id, login } = profile.parse(await user.json());

  verifyScopes(user.headers.get("x-oauth-scopes"), mode);

  if (id !== githubId) {
    throw new Error("Unexpected grant");
  }

  const measure = async (path: string) =>
    await compareRoute(request, path, comparison).catch(() => ({
      report: { error: "invalid-page" },
      accepted: undefined,
    }));

  const [authenticated, named] = await Promise.all([
    measure("/user/starred"),
    measure(`/users/${login}/starred`),
  ]);

  const nodes = new Map([
    ...(named.accepted ?? []),
    ...(authenticated.accepted ?? []),
  ]);

  const known = await sponsors(request, [...nodes.values()]);

  return {
    authenticated: authenticated.report,
    named: named.report,
    sponsorship: fixtures.map((key) => known.get(nodes.get(key) ?? "") ?? null),
  };
}
