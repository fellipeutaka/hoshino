import { neon, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";

import { env } from "#/config/env.ts";

import * as schema from "./schema.ts";

if (env.NODE_ENV !== "production") {
  const proxyPort = env.NODE_ENV === "test" ? 4445 : 4444;
  const localHost = "db.localtest.me";

  neonConfig.fetchEndpoint = (host) => {
    const [protocol, port] =
      host === localHost ? ["http", proxyPort] : ["https", 443];
    return `${protocol}://${host}:${port}/sql`;
  };

  const { hostname } = new URL(env.DATABASE_URL);
  neonConfig.useSecureWebSocket = hostname !== localHost;
  neonConfig.wsProxy = (host) =>
    host === localHost ? `${host}:${proxyPort}/v2` : `${host}/v2`;
}

const sql = neon(env.DATABASE_URL);

export const db = drizzle(sql, { schema });
