import { z } from "zod";

interface Comparison {
  githubId: number;
  token: string;
  fixtures: readonly number[];
  mode: "public" | "app" | "private";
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

const enrichment = z.object({
  data: z.object({
    nodes: z.array(
      z
        .object({ id: z.string(), hasSponsorshipsEnabled: z.boolean() })
        .nullable()
    ),
  }),
});

async function compareRoute(
  get: (url: string) => Promise<Response>,
  path: string,
  { fixtures, mode }: Comparison
) {
  let url = new URL(`https://api.github.com${path}?per_page=100`);
  let pages = 0;
  const wanted = new Set(fixtures);
  const found = new Map<number, string>();
  const accepted = new Map<number, string>();

  for (;;) {
    // oxlint-disable-next-line no-await-in-loop
    const response = await get(url.href);

    if (!response.ok) {
      return { report: { error: response.status } };
    }

    // oxlint-disable-next-line no-await-in-loop
    const page = stars.parse(await response.json());
    pages += 1;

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

    const link = response.headers.get("link");

    if (!link) {
      break;
    }

    const links = link.split(",").map((part) => {
      const match =
        /^<(?<href>[^>]+)>;\s*rel="(?<rel>next|prev|first|last)"$/u.exec(
          part.trim()
        );

      if (!match?.groups) {
        throw new Error("Malformed pagination");
      }

      return match.groups;
    });

    const next = links.filter(({ rel }) => rel === "next");

    if (!next.length) {
      break;
    }

    if (next.length !== 1) {
      throw new Error("Ambiguous pagination");
    }

    url = new URL(next[0].href);

    if (
      url.origin !== "https://api.github.com" ||
      url.pathname !== path ||
      Number(url.searchParams.get("page")) !== pages + 1 ||
      pages >= 100
    ) {
      throw new Error("Invalid page");
    }
  }

  return {
    accepted,
    report: {
      pages,
      fixtures: fixtures.map((id) => found.get(id) ?? "absent"),
    },
  };
}

async function sponsors(
  request: (url: string, body?: string) => Promise<Response>,
  nodes: Map<number, string>
) {
  const known = new Map<string, boolean>();

  if (nodes.size) {
    try {
      const response = await request(
        "https://api.github.com/graphql",
        JSON.stringify({
          query:
            "query($ids: [ID!]!) { nodes(ids: $ids) { ... on Repository { id hasSponsorshipsEnabled } } }",
          variables: { ids: [...nodes.values()] },
        })
      );

      if (!response.ok) {
        return known;
      }

      const { data } = enrichment.parse(await response.json());

      for (const node of data.nodes) {
        if (node) {
          known.set(node.id, node.hasSponsorshipsEnabled);
        }
      }
    } catch {
      // GraphQL availability does not determine REST coverage.
    }
  }

  return known;
}

// Server-side development measurement only. Fixture order identifies results without disclosing IDs.
export async function compareStarCoverage(comparison: Comparison) {
  const { githubId, token, fixtures, mode } = comparison;

  async function request(url: string, body?: string) {
    const response = await fetch(url, {
      redirect: "manual",
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "User-Agent": "hoshino-development",
        Accept: url.includes("/starred?")
          ? "application/vnd.github.star+json"
          : "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body,
    });

    return response;
  }

  const user = await request("https://api.github.com/user");

  if (!user.ok) {
    throw new Error("GitHub request failed");
  }

  const { id, login } = profile.parse(await user.json());

  const scopes = new Set(
    user.headers
      .get("x-oauth-scopes")
      ?.split(/[,\s]+/u)
      .filter(Boolean)
  );

  const expected = {
    app: [],
    public: ["read:user", "user:email"],
    private: ["repo"],
  }[mode];

  if (
    id !== githubId ||
    scopes.size !== expected.length ||
    expected.some((scope) => !scopes.has(scope))
  ) {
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

  const known = await sponsors(request, nodes);

  return {
    authenticated: authenticated.report,
    named: named.report,
    sponsorship: fixtures.map((key) => known.get(nodes.get(key) ?? "") ?? null),
  };
}
