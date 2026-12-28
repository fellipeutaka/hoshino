import { z } from "zod";

import { exchange, seal, checkAccess, api, identify, open } from "./github.ts";
/* oxlint-disable no-await-in-loop -- GitHub recommends serial requests to avoid secondary rate limits. Pages also depend on the preceding Link header. */
import { pages, sponsors } from "./pages.ts";
import type { Get } from "./pages.ts";
import {
  change,
  fail,
  PilotError,
  rotateCredential,
  invalidate,
  currentAccess,
  checkRefresh,
} from "./storage.ts";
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

async function* checkedPages(get: Get, endpoint: string) {
  for await (const response of pages(get, endpoint)) {
    checkAccess(response);
    yield await response.json();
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

  for await (const body of checkedPages(get, "/user/installations")) {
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

      for await (const response of checkedPages(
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

  for await (const body of checkedPages(get, "/user/starred")) {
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

async function snapshot(env: PilotEnv, user: Owner, access: string) {
  const until = Date.now() + 15 * 60 * 1000;

  const get: Get = async (path, init) => {
    const active = await currentAccess(env, user);

    if (
      !active ||
      Boolean(active.privateEnabled) !== Boolean(user.privateToken)
    ) {
      fail(409, "Access changed. Start again.");
    }

    const response = await api(access, path, init);

    if (response.status === 401) {
      checkAccess(response);
    }

    return response;
  };

  const rows = await list(env, get, !!user.privateToken);

  const flags = await sponsors(
    get,
    rows.map(({ repo }) => repo.node_id)
  );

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
  let claimed = false;

  try {
    const purpose = user.privateToken ? "private" : "public";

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

      if (user[`${purpose}RefreshUntil`] > Date.now()) {
        fail(409, "Refresh in progress.");
      }

      // A timed-out exchange may have consumed the refresh token at GitHub.
      if (user[`${purpose}RefreshUntil`]) {
        fail(412, "Reconnect GitHub.");
      }

      await change(env, user, `${purpose}RefreshUntil=?`, Date.now() + 60_000);
      claimed = true;
      token = await exchange(
        env,
        { grant_type: "refresh_token", refresh_token: token.refresh_token },
        purpose
      );
      await checkRefresh(env, user);
    }

    const access = token.access_token;

    if ((await identify(env, access, purpose)) !== user.githubId) {
      fail(412, "Reconnect GitHub.");
    }

    if (rotate) {
      await rotateCredential(
        env,
        user,
        await seal(env, user.githubId, purpose, token)
      );
      claimed = false;
    }

    return await snapshot(env, user, access);
  } catch (error) {
    if (claimed || (error instanceof PilotError && error.status === 412)) {
      await invalidate(env, user, true);
    } else if (error instanceof PilotError && error.status === 403) {
      await invalidate(env, user, false);
    }

    throw error;
  }
}
