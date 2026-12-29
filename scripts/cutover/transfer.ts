/* oxlint-disable no-await-in-loop -- Read bounded pages and write parents before children on the same D1 database. */
import { symmetricDecrypt } from "better-auth/crypto";
import { getTableColumns, getTableName } from "drizzle-orm";
import type { Table as DrizzleTable } from "drizzle-orm";
import { z } from "zod";

import {
  account,
  star,
  starTag,
  user,
  userTag,
  verification,
} from "../../src/db/schema.ts";

export class TransferError extends Error {
  override name = "TransferError";
}

// Dependency order matters for both ordinary and composite foreign keys.
const tables: DrizzleTable[] = [
  user,
  account,
  verification,
  star,
  userTag,
  starTag,
];

const pageSize = 100;

// The legacy Neon snapshot predates these D1 fields. A manual sync fills those
// of a star, the database gives a tag its first revision, and no agent added
// the tag assignments.
const d1StarColumns = [
  "sync_id",
  "github_created_at",
  "search_name",
  "search_description",
  "visibility",
];

const d1Columns = new Map([
  ["star", d1StarColumns],
  ["user_tag", ["revision"]],
  ["star_tag", ["change_id"]],
]);

const valueSchema = z.union([z.string(), z.int(), z.boolean(), z.null()]);
export const rowSchema = z.record(z.string(), valueSchema);
export const snapshotSchema = z.record(z.string(), z.array(rowSchema));

type Row = z.infer<typeof rowSchema>;

type Query = (sql: string, params: string[]) => Promise<Row[]>;

const postgresTimestamp = z.iso
  .datetime({ local: true })
  .regex(/T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/u);

function epochMicroseconds(value: Row[string]) {
  // PostgreSQL stores UTC wall time. Keep the fraction out of Date.parse,
  // which discards everything after the third decimal place.
  const [seconds, fraction = ""] = postgresTimestamp.parse(value).split(".");

  const microseconds =
    Date.parse(`${seconds}Z`) * 1000 + Number(fraction.padEnd(6, "0"));

  if (!Number.isSafeInteger(microseconds)) {
    throw new TransferError("Timestamp exceeds safe integer microseconds");
  }

  return microseconds;
}

function convert(
  value: Row[string],
  field: { dataType: string; notNull: boolean }
) {
  if (value === null && !field.notNull) {
    return null;
  }

  switch (field.dataType) {
    case "custom": {
      // The schema's only custom type is a UTC microsecond timestamp.
      return epochMicroseconds(value);
    }

    case "boolean": {
      return Number(z.boolean().parse(value));
    }

    case "number": {
      return z.int().parse(value);
    }

    case "string": {
      return z.string().parse(value);
    }

    default: {
      throw new TransferError("Unexpected column type");
    }
  }
}

function prepareTables(source: z.infer<typeof snapshotSchema>) {
  if (
    Object.keys(source).length !== tables.length ||
    tables.some((table) => !Object.hasOwn(source, getTableName(table)))
  ) {
    throw new TransferError("Unexpected source tables");
  }

  return tables.map((table) => {
    const name = getTableName(table);

    const fields = Object.values(getTableColumns(table)).filter(
      (field) => !d1Columns.get(name)?.includes(field.name)
    );

    const rows: Row[] = source[name].map((row) => {
      // The legacy Neon schema also stored Better Auth's GitHub issuer.
      const legacyAccount = name === "account" && Object.hasOwn(row, "issuer");

      if (
        legacyAccount &&
        (row.provider_id !== "github" || row.issuer !== "local:oauth:github")
      ) {
        throw new TransferError("Unexpected legacy account issuer");
      }

      if (Object.keys(row).length !== fields.length + Number(legacyAccount)) {
        throw new TransferError("Unexpected source schema");
      }

      return Object.fromEntries(
        fields.map((field) => [field.name, convert(row[field.name], field)])
      );
    });

    return { name, columns: fields.map((field) => field.name), rows };
  });
}

async function checkCredentials(accounts: Row[], key: string) {
  for (const row of accounts) {
    if (row.provider_id === "github") {
      for (const token of [row.access_token, row.refresh_token]) {
        if (token !== null) {
          try {
            await symmetricDecrypt({ key, data: z.string().parse(token) });
          } catch {
            throw new TransferError(
              "Check encrypted GitHub credentials and Better Auth secret"
            );
          }
        }
      }
    }
  }
}

type Table = ReturnType<typeof prepareTables>[number];

async function insertRows({ name, columns, rows }: Table, query: Query) {
  // One bound JSON parameter keeps private values out of SQL and CLI arguments.
  const names = columns.map((column) => `"${column}"`).join(",");

  const values = columns
    .map((column) => `json_extract(value,'$.${column}')`)
    .join(",");

  const sql = `INSERT INTO "${name}" (${names}) SELECT ${values} FROM json_each(?)`;

  for (let start = 0; start < rows.length; start += pageSize) {
    await query(sql, [JSON.stringify(rows.slice(start, start + pageSize))]);
  }
}

type Mode = "import" | "verify" | "resume";

function identity(row: Row) {
  return JSON.stringify([row.user_id, row.id, row.star_id, row.tag_id]);
}

// Comparing every field by owner and primary key checks per-user counts as
// well as changes that counts alone miss, such as swapped tag assignments.
async function missingRows(
  { name, columns, rows }: Table,
  query: Query,
  mode: Mode
) {
  const missing = new Map(rows.map((row) => [identity(row), row]));

  if (missing.size !== rows.length) {
    throw new TransferError(`Duplicate identity in ${name}`);
  }

  for (let offset = 0; ; offset += pageSize) {
    const page = await query(
      `SELECT * FROM "${name}" ORDER BY rowid LIMIT ${pageSize} OFFSET ?`,
      [String(offset)]
    );

    if (page.length && mode === "import") {
      throw new TransferError(`Target ${name} is not empty`);
    }

    for (const row of page) {
      const key = identity(row);
      const expected = missing.get(key);

      if (
        !expected ||
        columns.some((column) => expected[column] !== row[column]) ||
        (name === "star" &&
          d1StarColumns.some((column) => row[column] !== null))
      ) {
        throw new TransferError(`Unexpected or changed record in ${name}`);
      }

      missing.delete(key);
    }

    if (page.length < pageSize) {
      break;
    }
  }

  if (mode === "verify" && missing.size) {
    throw new TransferError(`Incomplete import in ${name}`);
  }

  return [...missing.values()];
}

export async function transfer(
  data: z.infer<typeof snapshotSchema>,
  query: Query,
  secret: string,
  mode: Mode
) {
  const prepared = prepareTables(data);
  const pending: Table[] = [];

  for (const table of prepared) {
    if (table.name === "account") {
      await checkCredentials(table.rows, secret);
    }

    pending.push({ ...table, rows: await missingRows(table, query, mode) });
  }

  if (mode !== "verify") {
    for (const table of pending) {
      await insertRows(table, query);
    }

    for (const table of prepared) {
      await missingRows(table, query, "verify");
    }
  }

  const violations = await query("PRAGMA foreign_key_check", []);

  if (violations.length) {
    throw new TransferError("Foreign key check failed");
  }

  return Object.fromEntries(
    prepared.map(({ name, rows }) => [name, rows.length])
  );
}
