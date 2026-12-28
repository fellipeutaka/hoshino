import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { auth } from "#/server/auth.ts";
import { createManualSyncProcedure } from "#/server/router/stars.ts";
import type { ManualStarSync } from "#/server/stars/manual-sync.ts";

const getSession = vi.spyOn(auth.api, "getSession");
const manualStarSync = vi.fn<ManualStarSync>();

describe("manual sync RPC", () => {
  beforeEach(() => {
    getSession.mockReset();
    manualStarSync.mockReset();
    manualStarSync.mockResolvedValue({ count: 1, partial: false });
  });

  it("passes the authenticated user to the Manual Star Sync operation", async () => {
    const now = new Date("2026-08-20T12:00:00.000Z");
    getSession.mockResolvedValue({
      session: {
        id: "session-123",
        createdAt: now,
        updatedAt: now,
        userId: "user-123",
        expiresAt: new Date("2026-08-21T12:00:00.000Z"),
        token: "session-token",
        ipAddress: null,
        userAgent: null,
      },
      user: {
        id: "user-123",
        createdAt: now,
        updatedAt: now,
        email: "user@example.com",
        emailVerified: false,
        name: "Test User",
        image: null,
      },
    });

    const sync = createManualSyncProcedure(manualStarSync);

    await expect(
      call(sync, undefined, { context: { headers: new Headers() } })
    ).resolves.toStrictEqual({ count: 1, partial: false });

    expect(manualStarSync).toHaveBeenCalledWith("user-123");
  });

  it("returns only the public sync count", async () => {
    const now = new Date("2026-08-20T12:00:00.000Z");
    getSession.mockResolvedValue({
      session: {
        id: "session-123",
        createdAt: now,
        updatedAt: now,
        userId: "user-123",
        expiresAt: new Date("2026-08-21T12:00:00.000Z"),
        token: "session-token",
        ipAddress: null,
        userAgent: null,
      },
      user: {
        id: "user-123",
        createdAt: now,
        updatedAt: now,
        email: "user@example.com",
        emailVerified: false,
        name: "Test User",
        image: null,
      },
    });

    const leakingManualStarSync = vi.fn<
      () => Promise<{ accessToken: string; count: number; partial: boolean }>
    >(async () => {
      await Promise.resolve();
      return {
        accessToken: "oauth-secret",
        count: 1,
        partial: false,
      };
    });
    const sync = createManualSyncProcedure(leakingManualStarSync);

    await expect(
      call(sync, undefined, { context: { headers: new Headers() } })
    ).resolves.toStrictEqual({ count: 1, partial: false });
  });

  it("rejects an unauthenticated request before syncing", async () => {
    getSession.mockResolvedValue(null);

    const sync = createManualSyncProcedure(manualStarSync);

    await expect(
      call(sync, undefined, { context: { headers: new Headers() } })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    expect(manualStarSync).not.toHaveBeenCalled();
  });
});
