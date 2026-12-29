/// <reference types="@cloudflare/vitest-plugin/types" />

import { call } from "@orpc/server";
import { memoryAdapter } from "better-auth/adapters/memory";
import { betterAuth } from "better-auth/minimal";
import { testUtils } from "better-auth/plugins";
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { env } from "#/config/env.ts";
import { db } from "#/db/index.ts";
import { user } from "#/db/schema.ts";
import { list } from "#/server/router/stars.ts";
import { secondaryStorage } from "#/server/secondary-storage.ts";

import { resetDatabase } from "./fixtures/d1.ts";
import { request } from "./fixtures/github-auth.ts";

async function spend(name: string, amount: number) {
  return await exports.AuthStorage.getByName(name).spend("usage", [
    { name: "requests", limit: 3, seconds: 10 },
    { name: "repositories", limit: 500, seconds: 60, amount },
  ]);
}

describe("Better Auth secondary storage", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("round-trips Better Auth's serialized session unchanged", async () => {
    const session = '{"user":{"name":"Ada"}}';
    await secondaryStorage.set("session", session);

    await expect(secondaryStorage.get("session")).resolves.toBe(session);
  });

  it("expires a session at its TTL while preserving entries without a deadline", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await secondaryStorage.set("short", "session", 30);
    await secondaryStorage.set("persistent", "value");

    await expect(secondaryStorage.get("short")).resolves.toBe("session");

    vi.setSystemTime(Date.now() + 30_000);

    await expect(secondaryStorage.get("short")).resolves.toBeNull();
    await expect(secondaryStorage.get("persistent")).resolves.toBe("value");
  });

  it("cleans up each deadline and stops scheduling alarms when none remain", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const storage = exports.AuthStorage.getByName("cleanup");
    await storage.set("later", "live", 60);
    await storage.set("sooner", "expired", 30);

    vi.setSystemTime(Date.now() + 30_000);

    await expect(storage.getAndDelete("sooner")).resolves.toBeUndefined();
    await expect(runDurableObjectAlarm(storage)).resolves.toBeTruthy();
    await expect(storage.get("later")).resolves.toBe("live");

    vi.setSystemTime(Date.now() + 30_000);

    await expect(runDurableObjectAlarm(storage)).resolves.toBeTruthy();
    await expect(runDurableObjectAlarm(storage)).resolves.toBeFalsy();
  });

  it("lets only one concurrent caller consume a verification value", async () => {
    const key = "verification:state";
    await secondaryStorage.set(key, "one-time");

    const results = await Promise.all([
      secondaryStorage.getAndDelete(key),
      secondaryStorage.getAndDelete(key),
    ]);

    expect(results).toStrictEqual(expect.arrayContaining(["one-time", null]));
    await expect(secondaryStorage.get(key)).resolves.toBeNull();
  });

  it("counts concurrent requests in a fixed window starting at the first request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const key = "rate-limit";

    const counts = await Promise.all(
      Array.from(
        { length: 5 },
        async () => await secondaryStorage.increment(key, 60)
      )
    );

    expect(counts.toSorted((a, b) => a - b)).toStrictEqual([1, 2, 3, 4, 5]);

    vi.setSystemTime(Date.now() + 59_000);

    await expect(secondaryStorage.increment(key, 60)).resolves.toBe(6);

    vi.setSystemTime(Date.now() + 1000);

    await expect(secondaryStorage.increment(key, 60)).resolves.toBe(1);
  });

  it("uses every budget or none, whatever each request costs", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    await expect(spend("all", 400)).resolves.toBeNull();
    // The refusal must not count as one of the three requests.
    await expect(spend("all", 101)).resolves.toMatchObject({
      name: "repositories",
      retryAfterSeconds: 60,
    });
    await expect(spend("all", 50)).resolves.toBeNull();
    await expect(spend("all", 50)).resolves.toBeNull();
    await expect(spend("all", 0)).resolves.toMatchObject({
      name: "requests",
      retryAfterSeconds: 10,
    });
  });

  it("restores each budget when its own window ends", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    await Promise.all([
      spend("windows", 200),
      spend("windows", 200),
      spend("windows", 100),
    ]);

    vi.setSystemTime(Date.now() + 10_000);

    await expect(spend("windows", 0)).resolves.toBeNull();
    await expect(spend("windows", 1)).resolves.toMatchObject({
      name: "repositories",
      retryAfterSeconds: 50,
    });
  });

  it("writes one row per request and nothing when a budget is spent", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const storage = exports.AuthStorage.getByName("budget-cost");

    const rowsWritten = async () =>
      await runInDurableObject(storage, async (instance, state) => {
        const execute = vi.spyOn(state.storage.sql, "exec");

        await instance.spend("usage", [
          { name: "user", limit: 3, seconds: 60 },
          { name: "connection", limit: 3, seconds: 60 },
        ]);

        const cursors = z
          .array(z.object({ value: z.object({ rowsWritten: z.number() }) }))
          .parse(execute.mock.results);

        execute.mockRestore();

        return cursors.reduce((sum, { value }) => sum + value.rowsWritten, 0);
      });

    await rowsWritten();

    await expect(rowsWritten()).resolves.toBe(1);
    await expect(rowsWritten()).resolves.toBe(1);
    await expect(rowsWritten()).resolves.toBe(0);
  });

  it("forgets budgets once they start over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const storage = exports.AuthStorage.getByName("budget-cleanup");
    await storage.spend("usage", [{ name: "user", limit: 3, seconds: 60 }]);

    vi.setSystemTime(Date.now() + 60_000);

    await expect(runDurableObjectAlarm(storage)).resolves.toBeTruthy();
    await expect(
      runInDurableObject(storage, (_, { storage: { sql } }) =>
        sql.exec("SELECT key FROM entries").toArray()
      )
    ).resolves.toStrictEqual([]);
  });

  it("immediately removes a session for subsequent requests", async () => {
    await secondaryStorage.set("revoked", "session", 60);
    await secondaryStorage.delete("revoked");

    await expect(secondaryStorage.get("revoked")).resolves.toBeNull();
  });

  it("accepts a pre-cutover cookie from durable storage and rejects it immediately after D1-backed sign-out", async () => {
    await resetDatabase();

    const previousAuth = betterAuth({
      baseURL: env.BETTER_AUTH_URL,
      secret: env.BETTER_AUTH_SECRET,
      secondaryStorage,
      database: memoryAdapter({ user: [], account: [] }),
      plugins: [testUtils()],
    });

    const { test } = await previousAuth.$context;
    const existing = await test.saveUser(test.createUser());
    const { headers, token } = await test.login({ userId: existing.id });
    const storage = exports.AuthStorage.getByName("better-auth");

    await expect(storage.get(token)).resolves.toBeDefined();

    await evictDurableObject(storage);

    await db.insert(user).values(existing);
    const cookie = headers.get("cookie") ?? "";
    const session = await request("get-session", cookie);

    await expect(session.json()).resolves.toMatchObject({
      user: { id: existing.id },
    });

    const context = { headers };

    await expect(call(list, {}, { context })).resolves.toMatchObject({
      items: [],
      total: 0,
    });

    await request("sign-out", cookie, {});
    const revoked = await request("get-session", cookie);

    await expect(revoked.json()).resolves.toBeNull();
    await expect(storage.get(token)).resolves.toBeUndefined();
  });
});
