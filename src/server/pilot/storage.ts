export class PilotError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "PilotError";
    this.status = status;
  }
}

export function fail(status: number, message: string): never {
  throw new PilotError(status, message);
}

export interface PilotEnv {
  PILOT_HTML: string;
  PILOT_DB: D1Database;
  PILOT_MODE: string;
  PILOT_CLIENT_ID: string;
  PILOT_CLIENT_SECRET: string;
  PILOT_KEY: string;
}

export interface Owner {
  localId: string;
  githubId: number;
  privateToken: string | null;
  publicToken: string | null;
  publicStars: string;
  privateStars: string;
  tags: string;
  evidenceUntil: number;
  publicRefreshUntil: number;
  privateRefreshUntil: number;
  sid: string;
  version: number;
}

const liveSession =
  "EXISTS(SELECT 1 FROM session WHERE githubId=owner.githubId AND sid=? AND expires>?)";

type SessionVersion = Pick<Owner, "githubId" | "version" | "sid">;

export async function currentAccess(env: PilotEnv, user: SessionVersion) {
  return await env.PILOT_DB.prepare(
    `SELECT privateToken IS NOT NULL AS privateEnabled FROM owner WHERE githubId=? AND version=? AND ${liveSession}`
  )
    .bind(user.githubId, user.version, user.sid, Date.now())
    .first<{ privateEnabled: number }>();
}

export async function saveTags(
  env: PilotEnv,
  user: Owner,
  tags: string,
  isPrivate: boolean
) {
  const now = Date.now();

  const result = await env.PILOT_DB.prepare(
    `UPDATE owner SET tags=? WHERE githubId=? AND version=? AND tags=? AND ${liveSession} AND (?=0 OR evidenceUntil>?)`
  )
    .bind(
      tags,
      user.githubId,
      user.version,
      user.tags,
      user.sid,
      now,
      Number(isPrivate),
      now
    )
    .run();

  if (!result.meta.changes) {
    fail(409, "Library changed. Try again.");
  }
}

export async function change(
  env: PilotEnv,
  user: SessionVersion,
  assignments: string,
  ...values: (string | number | null)[]
) {
  const result = await env.PILOT_DB.prepare(
    `UPDATE owner SET ${assignments},version=version+1 WHERE githubId=? AND version=? AND ${liveSession}`
  )
    .bind(...values, user.githubId, user.version, user.sid, Date.now())
    .run();

  if (!result.meta.changes) {
    fail(409, "Authorization changed. Try again.");
  }

  user.version += 1;
}

function refreshGuard(user: Owner) {
  const key = user.privateToken ? "private" : "public";
  const column = `${key}Token` as const;
  const now = Date.now();

  return {
    column,
    key,
    where: `githubId=? AND ${column}=? AND ${key}RefreshUntil>? AND ${liveSession}`,
    values: [user.githubId, user[column], now, user.sid, now],
  };
}

export async function checkRefresh(env: PilotEnv, user: Owner) {
  const { where, values } = refreshGuard(user);

  const active = await env.PILOT_DB.prepare(
    `SELECT 1 FROM owner WHERE ${where}`
  )
    .bind(...values)
    .first();

  if (!active) {
    fail(409, "Authorization changed. Try again.");
  }
}

export async function rotateCredential(
  env: PilotEnv,
  user: Owner,
  encrypted: string
) {
  const { column, key, where, values } = refreshGuard(user);

  const updated = await env.PILOT_DB.prepare(
    `UPDATE owner SET ${column}=?, ${key}RefreshUntil=0,version=version+1 WHERE ${where} RETURNING version`
  )
    .bind(encrypted, ...values)
    .first<{ version: number }>();

  if (!updated) {
    fail(409, "Authorization changed. Try again.");
  }

  user[column] = encrypted;
  user.version = updated.version;
}

const clearPrivate =
  "privateRefreshUntil=0,privateToken=NULL,evidenceUntil=0,privateStars='[]'";

export async function disablePrivate(env: PilotEnv, user: Owner) {
  const updated = await env.PILOT_DB.prepare(
    `UPDATE owner SET ${clearPrivate},version=version+1 WHERE githubId=? AND ${liveSession} RETURNING version`
  )
    .bind(user.githubId, user.sid, Date.now())
    .first<{ version: number }>();

  if (!updated) {
    fail(401, "Sign in first.");
  }

  return updated.version === user.version + 1;
}

// Denials follow the exact encrypted grant even across unrelated writes.
export async function invalidate(env: PilotEnv, user: Owner, retire: boolean) {
  if (!user.privateToken && (!retire || !user.publicToken)) {
    return;
  }

  const column = user.privateToken ? "privateToken" : "publicToken";

  const clear = user.privateToken
    ? clearPrivate
    : "publicRefreshUntil=0,publicToken=NULL";

  const result = await env.PILOT_DB.prepare(
    `UPDATE owner SET ${retire ? clear : "evidenceUntil=0"},version=version+1 WHERE githubId=? AND ${column}=?`
  )
    .bind(user.githubId, user[column])
    .run();

  if (!result.meta.changes) {
    fail(409, "Authorization changed. Try again.");
  }
}
