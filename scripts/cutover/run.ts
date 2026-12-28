import { readFile, realpath, stat } from "node:fs/promises";
import paths from "node:path";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import {
  transfer,
  TransferError,
  snapshotSchema,
  rowSchema,
} from "./transfer.ts";

const responseSchema = z.object({
  success: z.literal(true),
  result: z.tuple([
    z.object({
      success: z.literal(true),
      results: z.array(rowSchema),
    }),
  ]),
});

async function readSnapshot(path: string) {
  const file = await realpath(path);
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const info = await stat(file);
  const location = paths.relative(await realpath(root), file);

  if (
    !(location.startsWith(`..${paths.sep}`) || paths.isAbsolute(location)) ||
    !info.isFile() ||
    // oxlint-disable-next-line no-bitwise -- Reject any permissions for group or others.
    (info.mode & 0o077) !== 0
  ) {
    throw new TransferError(
      "Use a private snapshot (0600) outside the checkout"
    );
  }

  return snapshotSchema.parse(JSON.parse(await readFile(file, "utf-8")));
}

async function run() {
  const [mode, path, confirmation] = process.argv.slice(2);

  const {
    BETTER_AUTH_SECRET: secret,
    CLOUDFLARE_API_TOKEN: token,
    CLOUDFLARE_ACCOUNT_ID: account,
    HOSHINO_D1_ID: database,
  } = process.env;

  if (
    !secret ||
    !token ||
    !z
      .string()
      .regex(/^[a-f0-9]{32}$/u)
      .safeParse(account).success ||
    !z.uuid().safeParse(database).success ||
    confirmation !== `${account}/${database}` ||
    !path ||
    (mode !== "import" && mode !== "verify" && mode !== "resume")
  ) {
    throw new TransferError(
      "Check credentials, mode, snapshot path and account/database confirmation"
    );
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`;

  async function query(sql: string, params: string[]) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      redirect: "error",
      body: JSON.stringify({ sql, params }),
    });

    if (!response.ok) {
      throw new TransferError(`D1 query failed (HTTP ${response.status})`);
    }

    return responseSchema.parse(await response.json()).result[0].results;
  }

  const counts = await transfer(await readSnapshot(path), query, secret, mode);
  console.info("Verified D1 records", counts);
}

try {
  await run();
} catch (error) {
  // Never print response bodies, database parameters, or malformed input.
  console.error(
    error instanceof TransferError
      ? error.message
      : "Check snapshot, Better Auth secret and D1 connectivity"
  );
  process.exitCode = 1;
}
