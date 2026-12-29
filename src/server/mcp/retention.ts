import { gt, lte, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

const retention = 30 * 24 * 60 * 60 * 1000;

const cutoff = () => new Date(Date.now() - retention);

/**
 * Match records of agent changes from the last 30 days. Every read needs this,
 * because cleanup removes older ones later.
 */
export const retained = (createdAt: SQLiteColumn) => gt(createdAt, cutoff());

export const expired = (createdAt: SQLiteColumn) => lte(createdAt, cutoff());

/**
 * How long an agent can continue a large selection, counted from its first
 * batch. Long enough to resume the next day after an interruption.
 */
export const continuationLifetime = 24 * 60 * 60 * 1000;

export const continuable = (createdAt: SQLiteColumn) =>
  sql<number>`(${createdAt} > cast(unixepoch('subsec') * 1000000 as integer) - ${continuationLifetime * 1000})`;

export const abandoned = (createdAt: SQLiteColumn) =>
  lte(createdAt, new Date(Date.now() - continuationLifetime));

/** How long the owner can approve a request to change a whole tag. */
export const confirmationLifetime = 15 * 60 * 1000;

/**
 * Match requests the owner can still answer. The database reads the time as the
 * statement runs, so a batch that waited cannot approve a request too late.
 */
export const answerable = (createdAt: SQLiteColumn) =>
  sql<number>`(${createdAt} > cast(unixepoch('subsec') * 1000000 as integer) - ${confirmationLifetime * 1000})`;
