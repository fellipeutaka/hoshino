import { onTestFinished, vi } from "vitest";

export function captureSyncDiagnostics() {
  const log = vi.spyOn(console, "info").mockReturnValue(undefined);
  onTestFinished(() => {
    log.mockRestore();
  });

  return log.mock.calls;
}
