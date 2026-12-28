import { z } from "zod";

import { fail } from "./storage.ts";
import type { PilotEnv } from "./storage.ts";

export const oauthScopes = {
  public: "read:user user:email",
  private: "repo",
} as const;

export type Purpose = keyof typeof oauthScopes;

export function requireAppUser(token: string) {
  if (!/^ghu_.+/u.test(token)) {
    fail(412, "Expected a GitHub App user token.");
  }
}

export async function send(url: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  headers.set("User-Agent", "Hoshino-Local-Pilot");

  return await fetch(url, {
    ...init,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(12_000),
  });
}

export async function api(
  access: string,
  path: string,
  init: RequestInit = {}
) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${access}`);
  headers.set("X-GitHub-Api-Version", "2022-11-28");

  return await send(`https://api.github.com${path}`, { ...init, headers });
}

export function verifyScopes(actual: string | null, mode: Purpose | "app") {
  const expected = mode === "app" ? "" : oauthScopes[mode];
  const values = new Set(actual?.split(/[,\s]+/u).filter(Boolean));
  const allowed = expected.split(" ").filter(Boolean);

  if (
    (actual === null && mode !== "app") ||
    allowed.length !== values.size ||
    !allowed.every((scope) => values.has(scope))
  ) {
    fail(412, "GitHub permissions did not match. Authorize again.");
  }
}

const credential = z.object({
  expires_in: z.int().positive().optional(),
  refresh_token_expires_in: z.int().positive().optional(),
  refresh_token: z.string().min(1).optional(),
  access_token: z.string().min(1),
  token_type: z.literal("bearer"),
  scope: z.string(),
});

export async function exchange(
  env: PilotEnv,
  params: Record<string, string>,
  purpose: Purpose
) {
  const reply = await send("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json" },
    body: new URLSearchParams({
      client_id: env.PILOT_CLIENT_ID,
      client_secret: env.PILOT_CLIENT_SECRET,
      ...params,
    }),
  });

  if (reply.status >= 500 || reply.status === 429) {
    fail(502, "GitHub unavailable. Try later.");
  }

  const token = credential.safeParse(await reply.json());

  if (!reply.ok || !token.success) {
    fail(412, "Authorize again.");
  }

  if (env.PILOT_MODE === "app") {
    requireAppUser(token.data.access_token);
  }

  verifyScopes(token.data.scope, env.PILOT_MODE === "app" ? "app" : purpose);

  return { ...token.data, issued: Date.now() };
}

function retryTime(headers: Headers, exhausted: boolean) {
  const now = Date.now();
  const after = headers.get("retry-after") ?? "";
  const date = new Date(after);
  const reset = headers.get("x-ratelimit-reset") ?? "";

  const candidates = [
    /^\d+$/u.test(after) ? now + Number(after) * 1000 : 0,
    date.toUTCString() === after ? date.getTime() : 0,
    exhausted && /^\d+$/u.test(reset) ? Number(reset) * 1000 : 0,
  ];

  const time = candidates.find(
    (value) => value > now && new Date(value).getUTCFullYear() <= 9999
  );

  return time ? new Date(time).toISOString() : null;
}

export function checkAccess(response: Response) {
  if (response.status === 401) {
    fail(412, "GitHub access expired. Reconnect.");
  }

  if (response.status === 429 || response.status === 403) {
    const exhausted = response.headers.get("x-ratelimit-remaining") === "0";
    const retry = retryTime(response.headers, exhausted);

    if (retry || exhausted || response.status === 429) {
      fail(
        429,
        retry
          ? `Rate limit reached. Retry manually at ${retry}.`
          : "Rate limit reached. Try later."
      );
    }
  }

  if ([404, 403].includes(response.status)) {
    fail(403, "Could not verify GitHub access.");
  }

  if (!response.ok) {
    fail(502, "Could not complete request to GitHub.");
  }
}

export async function identify(
  env: PilotEnv,
  access: string,
  purpose: Purpose
) {
  const profile = await api(access, "/user");
  checkAccess(profile);
  const granted = profile.headers.get("x-oauth-scopes");

  verifyScopes(granted, env.PILOT_MODE === "app" ? "app" : purpose);

  const identity = z
    .object({ id: z.int().positive() })
    .safeParse(await profile.json());

  if (!profile.ok || !identity.success) {
    fail(412, "Could not verify GitHub account.");
  }

  if (purpose === "private") {
    return identity.data.id;
  }

  const emails = await api(access, "/user/emails");
  checkAccess(emails);

  if (
    !emails.ok ||
    !z
      .array(
        z.object({
          primary: z.boolean(),
          verified: z.boolean(),
          email: z.string().min(1),
        })
      )
      .parse(await emails.json())
      .some((email) => email.primary && email.verified)
  ) {
    fail(412, "A verified primary email is required.");
  }

  return identity.data.id;
}

function bytes(hex: string) {
  return Uint8Array.from(hex.match(/../gu) ?? [], (byte) =>
    Number.parseInt(byte, 16)
  );
}

async function cipher(
  env: PilotEnv,
  id: number,
  purpose: Purpose,
  iv: Uint8Array<ArrayBuffer>
) {
  const key = await crypto.subtle.importKey(
    "raw",
    bytes(env.PILOT_KEY),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"]
  );

  return {
    key,
    algorithm: {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(
        `${env.PILOT_MODE}:${env.PILOT_CLIENT_ID}:${id}:${purpose}`
      ),
    },
  };
}

export type Token = Awaited<ReturnType<typeof exchange>>;

export async function open(
  env: PilotEnv,
  id: number,
  purpose: Purpose,
  data: string | null
) {
  if (!data) {
    fail(412, "Reconnect GitHub.");
  }

  const { key, algorithm } = await cipher(
    env,
    id,
    purpose,
    bytes(data.slice(0, 24))
  );

  const plaintext = await crypto.subtle.decrypt(
    algorithm,
    key,
    bytes(data.slice(24))
  );

  return credential
    .extend({ issued: z.number() })
    .parse(JSON.parse(new TextDecoder().decode(plaintext)));
}

export async function seal(
  env: PilotEnv,
  id: number,
  purpose: Purpose,
  data: Token
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const { key, algorithm } = await cipher(env, id, purpose, iv);

  const encrypted = await crypto.subtle.encrypt(
    algorithm,
    key,
    new TextEncoder().encode(JSON.stringify(data))
  );

  return [...iv, ...new Uint8Array(encrypted)]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
}

export async function revoke(
  env: PilotEnv,
  id: number,
  encrypted: string | null
) {
  try {
    const token = await open(env, id, "private", encrypted);

    const reply = await send(
      `https://api.github.com/applications/${env.PILOT_CLIENT_ID}/token`,
      {
        method: "DELETE",
        headers: {
          authorization: `Basic ${btoa(`${env.PILOT_CLIENT_ID}:${env.PILOT_CLIENT_SECRET}`)}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ access_token: token.access_token }),
      }
    );

    return reply.status === 204;
  } catch {
    return false;
  }
}
