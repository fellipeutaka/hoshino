/// <reference types="@cloudflare/vitest-plugin/types" />

import { memoryAdapter } from "better-auth/adapters/memory";
import { betterAuth } from "better-auth/minimal";
import { testUtils } from "better-auth/plugins";
import { runDurableObjectAlarm } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { auth } from "#/server/auth.ts";
import { secondaryStorage } from "#/server/secondary-storage.ts";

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

  it("immediately removes a session for subsequent requests", async () => {
    await secondaryStorage.set("revoked", "session", 60);
    await secondaryStorage.delete("revoked");
    await expect(secondaryStorage.get("revoked")).resolves.toBeNull();
  });

  it("rejects the same session cookie on the first request after sign-out", async () => {
    const testAuth = betterAuth({
      ...auth.options,
      database: memoryAdapter({ user: [], account: [] }),
      plugins: [testUtils()],
    });
    const { test } = await testAuth.$context;
    const user = await test.saveUser(test.createUser());
    const { headers } = await test.login({ userId: user.id });

    const getSession = async () => {
      const response = await auth.handler(
        new Request(`${auth.options.baseURL}/api/auth/get-session`, { headers })
      );
      expect(response.status).toBe(200);
      return await response.json();
    };

    await expect(getSession()).resolves.toMatchObject({
      user: { id: user.id },
    });
    await testAuth.api.signOut({ headers });
    await expect(getSession()).resolves.toBeNull();
  });
});
