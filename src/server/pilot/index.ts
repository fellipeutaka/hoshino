import { revoke, exchange, identify, seal, publicScopes } from "./github.ts";
import { library, tag } from "./library.ts";
import { fail, change, PilotError } from "./storage.ts";
import type { PilotEnv, Owner } from "./storage.ts";
import { sync } from "./sync.ts";

const origin = "http://127.0.0.1:8749";
const callback = `${origin}/callback`;
const encoder = new TextEncoder();

function random() {
  return crypto.randomUUID() + crypto.randomUUID();
}

async function hash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));

  return btoa(String.fromCodePoint(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function redirect(location: string, value: string) {
  return new Response(null, {
    status: 303,
    headers: {
      location,
      "set-cookie": `${value}; Path=/; HttpOnly; SameSite=Lax`,
    },
  });
}

async function start(env: PilotEnv, user: Owner | null, privateFlow: boolean) {
  const state = random();
  const browser = random();
  const verifier = random();
  await env.PILOT_DB.prepare("INSERT INTO challenge VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(
      state,
      await hash(browser),
      verifier,
      env.PILOT_CLIENT_ID,
      user?.sid ?? null,
      user?.githubId ?? null,
      user?.version ?? null,
      Number(privateFlow),
      Date.now() + 300_000
    )
    .run();

  const params = new URLSearchParams({
    client_id: env.PILOT_CLIENT_ID,
    redirect_uri: callback,
    state,
    scope: privateFlow ? "repo" : publicScopes,
    code_challenge_method: "S256",
    code_challenge: await hash(verifier),
  });

  if (env.PILOT_MODE === "app") {
    params.delete("scope");
  }

  return redirect(
    `https://github.com/login/oauth/authorize?${params}`,
    `flow=${browser}`
  );
}

function cookie(req: Request, name: string) {
  return (
    req.headers
      .get("cookie")
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith(`${name}=`))
      ?.slice(name.length + 1) ?? ""
  );
}

async function finish(req: Request, env: PilotEnv, params: URLSearchParams) {
  const db = env.PILOT_DB;

  const flow = await db
    .prepare(
      "DELETE FROM challenge WHERE state=? AND browser=? AND client=? AND expires>? RETURNING *"
    )
    .bind(
      params.get("state"),
      await hash(cookie(req, "flow")),
      env.PILOT_CLIENT_ID,
      Date.now()
    )
    .first<
      Pick<Owner, "githubId" | "version" | "sid"> & {
        verifier: string;
        privateFlow: number;
      }
    >();

  const code = params.get("code");

  if (!flow || !code || params.has("error")) {
    fail(400, "Authorization canceled or expired.");
  }

  const purpose = flow.privateFlow ? "repo" : publicScopes;

  if (flow.sid) {
    const sid = await hash(cookie(req, "pilot"));

    const valid =
      sid === flow.sid &&
      (await db
        .prepare(
          "SELECT 1 FROM session JOIN owner USING(githubId) WHERE sid=? AND githubId=? AND version=? AND expires>?"
        )
        .bind(sid, flow.githubId, flow.version, Date.now())
        .first());

    if (!valid) {
      fail(400, "Expired session or consent.");
    }
  }

  const token = await exchange(
    env,
    { code, code_verifier: flow.verifier, redirect_uri: callback },
    purpose
  );

  const id = await identify(env, token.access_token, purpose);

  if (flow.sid) {
    if (id !== flow.githubId) {
      fail(412, "Use the same GitHub account.");
    }

    await change(
      env,
      flow,
      flow.privateFlow
        ? "privateToken=?,evidenceUntil=0,refreshUntil=0,privateStars='[]'"
        : "publicToken=?,refreshUntil=0",
      await seal(env, id, purpose, token)
    );

    return redirect("/", "flow=");
  }

  const sid = random();
  const encrypted = await seal(env, id, purpose, token);
  await db.batch([
    db
      .prepare(
        "INSERT INTO owner(githubId,localId,client,publicToken) VALUES(?,?,?,?) ON CONFLICT(githubId) DO UPDATE SET refreshUntil=0,publicToken=excluded.publicToken, version=version+1 WHERE client=excluded.client"
      )
      .bind(id, random(), env.PILOT_CLIENT_ID, encrypted),
    db
      .prepare(
        "INSERT INTO session SELECT ?,githubId,? FROM owner WHERE githubId=? AND client=?"
      )
      .bind(await hash(sid), Date.now() + 86_400_000, id, env.PILOT_CLIENT_ID),
  ]);

  return redirect("/", `pilot=${sid}`);
}

async function route(req: Request, env: PilotEnv) {
  const url = new URL(req.url);

  if (
    url.origin !== origin ||
    (req.method === "POST" && req.headers.get("origin") !== origin)
  ) {
    return new Response(null, { status: 403 });
  }

  if (
    !["app", "oauth"].includes(env.PILOT_MODE) ||
    !env.PILOT_CLIENT_ID ||
    !env.PILOT_CLIENT_SECRET ||
    !/^[a-f0-9]{64}$/iu.test(env.PILOT_KEY)
  ) {
    fail(503, "Configure the development pilot.");
  }

  if (url.pathname === "/" && req.method === "GET") {
    const nonce = random();

    return new Response(
      env.PILOT_HTML.replace("MODE", env.PILOT_MODE).replace("NONCE", nonce),
      {
        headers: {
          "content-type": "text/html;charset=utf-8",
          "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`,
        },
      }
    );
  }

  if (req.method === "POST" && ["/login", "/enable"].includes(url.pathname)) {
    const body = await req.text();

    if (url.search || (body !== "" && body !== "{}")) {
      fail(400, "Unexpected parameters.");
    }
  }

  if (url.pathname === "/callback" && req.method === "GET") {
    return await finish(req, env, url.searchParams);
  }

  return await authenticated(req, env, url);
}

async function authenticated(req: Request, env: PilotEnv, url: URL) {
  const sid = await hash(cookie(req, "pilot"));

  const user = await env.PILOT_DB.prepare(
    "SELECT owner.*,sid FROM session JOIN owner USING(githubId) WHERE sid=? AND expires>? AND client=?"
  )
    .bind(sid, Date.now(), env.PILOT_CLIENT_ID)
    .first<Owner>();

  if (url.pathname === "/login" && req.method === "POST") {
    return await start(env, user, false);
  }

  if (!user) {
    fail(401, "Sign in first.");
  }

  if (url.pathname === "/enable" && req.method === "POST") {
    return await start(env, user, true);
  }

  if (url.pathname === "/disable" && req.method === "POST") {
    const updated = await env.PILOT_DB.prepare(
      "UPDATE owner SET refreshUntil=0,privateToken=NULL,evidenceUntil=0,privateStars='[]',version=version+1 WHERE githubId=? AND EXISTS(SELECT 1 FROM session WHERE sid=? AND expires>?) RETURNING version"
    )
      .bind(user.githubId, sid, Date.now())
      .first<{ version: number }>();

    if (!updated) {
      fail(401, "Sign in first.");
    }

    return Response.json({
      revoked:
        updated.version === user.version + 1 &&
        (await revoke(env, user.githubId, user.privateToken)),
    });
  }

  if (url.pathname === "/sync" && req.method === "POST") {
    return await sync(env, user);
  }

  if (url.pathname === "/tags" && req.method === "POST") {
    return await tag(req, env, user);
  }

  if (["/library", "/export"].includes(url.pathname) && req.method === "GET") {
    return library(user, url.searchParams);
  }

  if (url.pathname === "/logout" && req.method === "POST") {
    await env.PILOT_DB.prepare("DELETE FROM session WHERE sid=?")
      .bind(sid)
      .run();

    return new Response(null, {
      status: 204,
      headers: {
        "set-cookie": "pilot=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
      },
    });
  }

  return new Response(null, { status: 404 });
}

export default {
  async fetch(req: Request, env: PilotEnv) {
    let response: Response;

    try {
      response = await route(req, env);
    } catch (error) {
      const problem =
        error instanceof PilotError
          ? error
          : new PilotError(502, "Could not complete request. Try again.");

      response =
        new URL(req.url).pathname === "/callback" &&
        req.headers.get("accept")?.includes("text/html")
          ? redirect("/?authorization=failed", "flow=")
          : Response.json(
              { message: problem.message },
              { status: problem.status }
            );
    }

    response.headers.set("cache-control", "no-store");
    response.headers.set(
      "referrer-policy",
      new URL(req.url).pathname === "/" ? "same-origin" : "no-referrer"
    );

    return response;
  },
};
