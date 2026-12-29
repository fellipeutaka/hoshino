import { gt, lte } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

const retention = 30 * 24 * 60 * 60 * 1000;

const cutoff = () => new Date(Date.now() - retention);

/**
 * Match records of agent changes from the last 30 days. Every read needs this,
 * because cleanup removes older ones later.
 */
export const retained = (createdAt: SQLiteColumn) => gt(createdAt, cutoff());

export const expired = (createdAt: SQLiteColumn) => lte(createdAt, cutoff());
