/* oxlint-disable no-await-in-loop, react-doctor/async-await-in-loop -- GitHub recommends serial requests to avoid secondary rate limits. Pages also depend on the preceding Link header. */
import { z } from "zod";

import {
  exchange,
  seal,
  checkAccess,
  api,
  identify,
  open,
  publicScopes,
} from "./github.ts";
import { change, fail, PilotError } from "./storage.ts";
import type { PilotEnv, Owner } from "./storage.ts";

const page = z.array(
  z.object({
    starred_at: z.iso.datetime(),
    repo: z.object({
      id: z.int().positive(),
      node_id: z.string(),
      full_name: z.string(),
      language: z.string().nullish(),
      private: z.boolean().nullish(),
      visibility: z.string().nullish(),
    }),
  })
);

type Star = z.infer<typeof page>[number];

type Get = (path: string, init?: RequestInit) => Promise<Response>;

async function* pages(get: Get, endpoint: string) {
  let path = `${endpoint}?per_page=100`;
  const visited = new Set<string>();

  while (path) {
    if (visited.has(path)) {
      fail(502, "Incomplete pagination.");
    }

    visited.add(path);

    const response = await get(path, {
      headers: {
        accept:
          endpoint === "/user/starred"
            ? "application/vnd.github.star+json"
            : "application/vnd.github+json",
      },
    });

    checkAccess(response);
    yield await response.json();

    const link = response.headers
      .get("link")
      ?.split(",")
      .find((value) => value.includes('rel="next"'));

    if (!link) {
      break;
    }

    const next = new URL(/<(?<url>[^>]+)>/u.exec(link)?.groups?.url ?? "");

    if (
      next.origin !== "https://api.github.com" ||
      next.pathname !== endpoint
    ) {
      fail(502, "Unexpected pagination link.");
    }

    path = next.pathname + next.search;
  }
}

const inventory = z.object({
  installations: z.array(
    z.object({
      id: z.int().positive(),
      client_id: z.string().optional(),
      suspended_at: z.string().nullable(),
      permissions: z.record(z.string(), z.string()),
    })
  ),
});

const repositories = z.object({
  repositories: z.array(z.object({ id: z.int().positive() })),
});

async function installed(get: Get, client: string) {
  const ids = new Set<number>();

  for await (const body of pages(get, "/user/installations")) {
    for (const installation of inventory.parse(body).installations) {
      if (
        installation.suspended_at ||
        (installation.client_id && installation.client_id !== client)
      ) {
        continue;
      }

      if (
        installation.permissions.metadata !== "read" ||
        Object.entries(installation.permissions).some(
          ([key, value]) =>
            !["metadata", "starring", "emails"].includes(key) ||
            value !== "read"
        )
      ) {
        fail(412, "Review the development app permissions.");
      }

      for await (const response of pages(
        get,
        `/user/installations/${installation.id}/repositories`
      )) {
        for (const repo of repositories.parse(response).repositories) {
          ids.add(repo.id);
        }
      }
    }
  }

  return ids;
}

async function list(env: PilotEnv, get: Get, includePrivate: boolean) {
  const result: Star[] = [];

  const eligible =
    includePrivate && env.PILOT_MODE === "app"
      ? await installed(get, env.PILOT_CLIENT_ID)
      : null;

  for await (const body of pages(get, "/user/starred")) {
    for (const row of page.parse(body)) {
      if (row.repo.visibility === "public" && row.repo.private === false) {
        result.push(row);
      }

      if (
        includePrivate &&
        row.repo.visibility === "private" &&
        row.repo.private === true &&
        (!eligible || eligible.has(row.repo.id))
      ) {
        result.push(row);
      }
    }
  }

  return result;
}

const enrichment = z.object({
  data: z.object({
    nodes: z.array(
      z
        .object({
          id: z.string(),
          hasSponsorshipsEnabled: z.boolean().nullish(),
        })
        .nullable()
    ),
  }),
});

async function sponsors(get: Get, stars: Star[]) {
  const flags = new Map<string, boolean>();

  for (let i = 0; i < stars.length; i += 100) {
    const ids = stars.slice(i, i + 100).map((s) => s.repo.node_id);

    try {
      const reply = await get("/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          query:
            "query ($ids: [ID!]!) { nodes(ids:$ids) { ... on Repository { id hasSponsorshipsEnabled } } }",
          variables: { ids },
        }),
      });

      if (reply.status === 401) {
        checkAccess(reply);
      }

      if (reply.ok) {
        for (const node of enrichment.parse(await reply.json()).data.nodes) {
          if (
            node &&
            node.hasSponsorshipsEnabled !== null &&
            node.hasSponsorshipsEnabled !== undefined
          ) {
            flags.set(node.id, node.hasSponsorshipsEnabled);
          }
        }
      }
    } catch (error) {
      if (error instanceof PilotError) {
        throw error;
      }
      // Missing enrichment never discards verified REST rows.
    }
  }

  return flags;
}

async function snapshot(env: PilotEnv, user: Owner) {
  const purpose = user.privateToken ? "repo" : publicScopes;

  let token = await open(
    env,
    user.githubId,
    purpose,
    user.privateToken ?? user.publicToken
  );

  const rotate =
    token.expires_in !== undefined &&
    token.issued + token.expires_in * 1000 <= Date.now() + 5000;

  if (rotate) {
    if (
      !token.refresh_token ||
      (token.refresh_token_expires_in !== undefined &&
        token.issued + token.refresh_token_expires_in * 1000 <= Date.now())
    ) {
      fail(412, "Reconnect GitHub.");
    }

    if (user.refreshUntil > Date.now()) {
      fail(409, "Refresh in progress.");
    }

    await change(env, user, "refreshUntil=?", Date.now() + 60_000);
    token = await exchange(
      env,
      { grant_type: "refresh_token", refresh_token: token.refresh_token },
      purpose
    );
  }

  const access = token.access_token;

  if ((await identify(env, access, purpose)) !== user.githubId) {
    fail(412, "Reconnect GitHub.");
  }

  if (rotate) {
    await change(
      env,
      user,
      user.privateToken
        ? "refreshUntil=0,privateToken=?"
        : "refreshUntil=0,publicToken=?",
      await seal(env, user.githubId, purpose, token)
    );
  }

  const until = Date.now() + 15 * 60 * 1000;

  const get: Get = async (path, init) => {
    const active = await env.PILOT_DB.prepare(
      "SELECT 1 FROM session JOIN owner USING(githubId) WHERE githubId=? AND sid=? AND version=? AND expires>?"
    )
      .bind(user.githubId, user.sid, user.version, Date.now())
      .first();

    if (!active) {
      fail(409, "Access changed. Start again.");
    }

    return await api(access, path, init);
  };

  const rows = await list(env, get, !!user.privateToken);
  const flags = await sponsors(get, rows);

  const stars = rows.map(({ repo, starred_at }) => ({
    id: repo.id,
    private: repo.private,
    name: repo.full_name,
    language: repo.language ?? null,
    starredAt: starred_at,
    sponsorable: flags.get(repo.node_id) ?? null,
  }));

  await change(
    env,
    user,
    "publicStars=?,privateStars=?,evidenceUntil=?",
    JSON.stringify(stars.filter((s) => !s.private)),
    JSON.stringify(stars.filter((s) => s.private)),
    user.privateToken ? until : 0
  );

  return Response.json({
    partial: stars.some((star) => star.sponsorable === null),
  });
}

export async function sync(env: PilotEnv, user: Owner) {
  try {
    return await snapshot(env, user);
  } catch (error) {
    if (error instanceof PilotError) {
      if (error.status === 412) {
        await change(
          env,
          user,
          user.privateToken
            ? "refreshUntil=0,privateToken=NULL,evidenceUntil=0,privateStars='[]'"
            : "refreshUntil=0,publicToken=NULL"
        );
      } else if (error.status === 403) {
        await change(env, user, "evidenceUntil=0");
      }
    }

    throw error;
  }
}
