import { gt, lte, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

const retention = 30 * 24 * 60 * 60 * 1000;

const cutoff = (lifetime: number) => new Date(Date.now() - lifetime);

/**
 * Match records of agent changes from the last 30 days. Every read needs this,
 * because cleanup removes older ones later.
 */
export const retained = (createdAt: SQLiteColumn) =>
  gt(createdAt, cutoff(retention));

export const expired = (createdAt: SQLiteColumn) =>
  lte(createdAt, cutoff(retention));

// The database reads the time as the statement runs, so a batch that waited
// cannot use a record too late.
const youngerThan = (lifetime: number, createdAt: SQLiteColumn) =>
  sql<number>`(${createdAt} > cast(unixepoch('subsec') * 1000000 as integer) - ${lifetime * 1000})`;

/**
 * How long an agent can continue a large selection, counted from its first
 * batch. Long enough to resume the next day after an interruption.
 */
export const continuationLifetime = 24 * 60 * 60 * 1000;

export const continuable = (createdAt: SQLiteColumn) =>
  youngerThan(continuationLifetime, createdAt);

export const abandoned = (createdAt: SQLiteColumn) =>
  lte(createdAt, cutoff(continuationLifetime));

/** How long the owner can approve a request to change a whole tag. */
export const confirmationLifetime = 15 * 60 * 1000;

/** How long an agent can apply a preview. */
export const previewLifetime = 5 * 60 * 1000;

/** Match requests the owner can still answer. */
export const answerable = (createdAt: SQLiteColumn) =>
  youngerThan(confirmationLifetime, createdAt);

/** Match previews that can still be applied. */
export const applicable = (createdAt: SQLiteColumn) =>
  youngerThan(previewLifetime, createdAt);

/** Match previews to erase. */
export const previewExpired = (createdAt: SQLiteColumn) =>
  lte(createdAt, cutoff(previewLifetime));
