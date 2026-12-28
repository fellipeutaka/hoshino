import { env } from "cloudflare:workers";
import { vi } from "vitest";

function cooldownDeadline() {
  return new Date(Date.now() + env.MANUAL_SYNC_COOLDOWN_SECONDS * 1000);
}

export function useSyncClock() {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: new Date("2030-01-01T00:00:00Z"),
  });

  return cooldownDeadline();
}

export function advancePastCooldown() {
  vi.setSystemTime(cooldownDeadline());
}
