import { afterEach, describe, expect, it, vi } from "vitest";

import { compareStarCoverage } from "#/server/pilot/coverage.ts";

const subject = {
  githubId: 123,
  token: "synthetic-token",
  fixtures: [901, 902, 903, 904],
};

function star(id: number, visibility = "public") {
  return {
    repo: {
      id,
      node_id: `node-${id}`,
      private: visibility === "private",
      visibility,
    },
    starred_at: "2026-08-20T12:00:00Z",
  };
}

function github(pages: Record<string, Response>, token = subject.token) {
  const queried: string[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);

      expect(url.origin).toBe("https://api.github.com");
      expect(request.redirect).toBe("manual");
      expect(request.headers.get("authorization")).toBe(`Bearer ${token}`);

      if (url.pathname === "/graphql") {
        const { variables } = await request.json<{
          variables: { ids: string[] };
        }>();

        queried.push(...variables.ids);

        return Response.json({
          data: {
            nodes: [{ id: "node-901", hasSponsorshipsEnabled: false }, null],
          },
        });
      }

      expect(request.headers.get("accept")).toBe(
        url.pathname.endsWith("/starred")
          ? "application/vnd.github.star+json"
          : "application/vnd.github+json"
      );

      return (
        pages[url.pathname + url.search] ?? new Response(null, { status: 404 })
      );
    }
  );

  return queried;
}

describe("Development coverage comparison", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("compares both routes for the same private profile and enriches only verified public fixtures", async () => {
    const queried = github({
      "/user": Response.json(
        { id: 123, login: "tester", email: null },
        { headers: { "X-OAuth-Scopes": "user:email, read:user" } }
      ),
      "/user/starred?per_page=100": Response.json(
        [star(902, "private"), star(903, "internal"), star(904, "unknown")],
        {
          headers: {
            link: '<https://api.github.com/user/starred?per_page=100&page=2>; rel="next"',
          },
        }
      ),
      "/user/starred?per_page=100&page=2": Response.json([star(901)]),
      "/users/tester/starred?per_page=100": Response.json([]),
    });

    const report = await compareStarCoverage({ ...subject, mode: "public" });

    expect(report).toStrictEqual({
      authenticated: {
        pages: 2,
        fixtures: ["public", "excluded", "excluded", "excluded"],
      },
      named: { pages: 1, fixtures: ["absent", "absent", "absent", "absent"] },
      sponsorship: [false, null, null, null],
    });
    expect(queried).toStrictEqual(["node-901"]);
  });

  it("finds the same public star on both routes with a public profile and narrow OAuth", async () => {
    const queried = github({
      "/user": Response.json(
        { id: 123, login: "tester", email: "tester@example.invalid" },
        { headers: { "x-oauth-scopes": "read:user user:email" } }
      ),
      "/user/starred?per_page=100": Response.json([star(901)]),
      "/users/tester/starred?per_page=100": Response.json([star(901)]),
    });

    const report = await compareStarCoverage({ ...subject, mode: "public" });

    const route = {
      pages: 1,
      fixtures: ["public", "absent", "absent", "absent"],
    };

    expect(report).toStrictEqual({
      authenticated: route,
      named: route,
      sponsorship: [false, null, null, null],
    });
    expect(queried).toStrictEqual(["node-901"]);
  });

  it.each(["app", "public", "private"] as const)(
    "keeps a masked authenticated 404 separate from named coverage for %s",
    async (mode) => {
      const token = mode === "app" ? "ghu_synthetic" : subject.token;

      const scope = {
        app: "",
        public: "read:user user:email",
        private: "repo",
      }[mode];

      github(
        {
          "/user": Response.json(
            { id: 123, login: "tester" },
            { headers: { "x-oauth-scopes": scope } }
          ),
          "/user/starred?per_page=100": new Response(null, { status: 404 }),
          "/users/tester/starred?per_page=100": Response.json([star(901)]),
        },
        token
      );

      await expect(
        compareStarCoverage({ ...subject, mode, token })
      ).resolves.toMatchObject({
        authenticated: { error: 404 },
        named: { pages: 1, fixtures: ["public", "absent", "absent", "absent"] },
      });
    }
  );

  it.each(["ghs_installation", "gho_oauth", "synthetic-token"])(
    "rejects %s before measuring App coverage",
    async (token) => {
      const fetcher = vi.fn<typeof fetch>();
      vi.stubGlobal("fetch", fetcher);

      await expect(
        compareStarCoverage({ ...subject, token, mode: "app" })
      ).rejects.toThrow("GitHub App user token");
      expect(fetcher).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["no installation", []],
    ["selected", [902]],
    ["all personal", [902, 903]],
    ["organization", [902, 903, 904]],
    ["removed", []],
  ] as const)(
    "measures GitHub App user access with %s against the same four fixtures",
    async (_, included) => {
      const rows = [star(901), ...included.map((id) => star(id, "private"))];

      const queried = github(
        {
          "/user": Response.json({
            id: 123,
            login: "tester",
            email: "tester@example.invalid",
          }),
          "/user/starred?per_page=100": Response.json(rows),
          "/users/tester/starred?per_page=100": Response.json(rows),
        },
        "ghu_synthetic"
      );

      const report = await compareStarCoverage({
        ...subject,
        token: "ghu_synthetic",
        mode: "app",
      });

      const matches = ["public", ...included.map(() => "private")];

      while (matches.length < 4) {
        matches.push("absent");
      }

      expect(report).toStrictEqual({
        authenticated: { pages: 1, fixtures: matches },
        named: { pages: 1, fixtures: matches },
        sponsorship: [false, null, null, null],
      });
      expect(queried).toStrictEqual([
        "node-901",
        ...included.map((id) => `node-${id}`),
      ]);
    }
  );

  it("separates private OAuth coverage from named-route and sponsorship failures", async () => {
    const queried = github({
      "/user": Response.json(
        { id: 123, login: "tester" },
        { headers: { "X-OAuth-Scopes": "repo" } }
      ),
      "/user/starred?per_page=100": Response.json([
        star(901),
        star(902, "private"),
      ]),
      "/users/tester/starred?per_page=100": new Response("sensitive", {
        status: 403,
      }),
    });

    const report = await compareStarCoverage({ ...subject, mode: "private" });

    expect(report).toStrictEqual({
      authenticated: {
        pages: 1,
        fixtures: ["public", "private", "absent", "absent"],
      },
      named: { error: 403 },
      sponsorship: [false, null, null, null],
    });
    expect(queried).toStrictEqual(["node-901", "node-902"]);
  });

  it("reports a malformed timestamp separately without exposing the response or enriching staged rows", async () => {
    const queried = github({
      "/user": Response.json(
        { id: 123, login: "tester" },
        { headers: { "X-OAuth-Scopes": "read:user user:email" } }
      ),
      "/user/starred?per_page=100": Response.json([
        star(901),
        { ...star(902), starred_at: "sensitive" },
      ]),
      "/users/tester/starred?per_page=100": Response.json([]),
    });

    const report = await compareStarCoverage({ ...subject, mode: "public" });

    expect(report.authenticated).toStrictEqual({ error: "invalid-page" });
    expect(queried).toStrictEqual([]);
  });

  it("does not interpret an invalid next link as evidence that fixtures are absent", async () => {
    const queried = github({
      "/user": Response.json(
        { id: 123, login: "tester" },
        { headers: { "X-OAuth-Scopes": "read:user user:email" } }
      ),
      "/user/starred?per_page=100": Response.json([star(901)], {
        headers: { link: 'invalid; rel="next"' },
      }),
      "/users/tester/starred?per_page=100": Response.json([]),
    });

    const report = await compareStarCoverage({ ...subject, mode: "public" });

    expect(report.authenticated).toStrictEqual({ error: "invalid-page" });
    expect(queried).toStrictEqual([]);
  });
});
