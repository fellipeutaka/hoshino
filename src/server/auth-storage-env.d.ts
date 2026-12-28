import type { AuthStorage } from "./auth-storage.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      AUTH_STORAGE: DurableObjectNamespace<AuthStorage>;
    }
  }
}
