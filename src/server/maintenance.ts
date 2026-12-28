export { AuthStorage } from "./auth-storage.ts";

// Keep the SQLite namespace during cutovers without loading auth or accepting writes.
export default {
  fetch() {
    return new Response("Hoshino is temporarily unavailable for maintenance.", {
      headers: { "Cache-Control": "no-store", "Retry-After": "300" },
      status: 503,
    });
  },
};
