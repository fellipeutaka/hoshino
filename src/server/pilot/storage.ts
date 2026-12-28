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
  refreshUntil: number;
  sid: string;
  version: number;
}

export async function change(
  env: PilotEnv,
  user: Pick<Owner, "githubId" | "version" | "sid">,
  assignments: string,
  ...values: (string | number | null)[]
) {
  const result = await env.PILOT_DB.prepare(
    `UPDATE owner SET ${assignments},version=version+1 WHERE githubId=? AND version=? AND EXISTS(SELECT 1 FROM session WHERE githubId=owner.githubId AND sid=? AND expires>?)`
  )
    .bind(...values, user.githubId, user.version, user.sid, Date.now())
    .run();

  if (!result.meta.changes) {
    fail(409, "Authorization changed. Try again.");
  }

  user.version += 1;
}
