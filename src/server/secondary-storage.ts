import "@tanstack/react-start/server-only";
import type { SecondaryStorage } from "better-auth/db";

// Resolve per request. Node also loads the auth config, and RPC stubs cannot cross requests.
async function authStorage() {
  const { env } = await import("cloudflare:workers");
  return env.AUTH_STORAGE.getByName("better-auth");
}

export const secondaryStorage = {
  async get(key) {
    const storage = await authStorage();
    return await storage.get(key);
  },
  async set(key, value, ttl?: number) {
    const storage = await authStorage();
    await storage.set(key, value, ttl);
  },
  async delete(key) {
    const storage = await authStorage();
    await storage.delete(key);
  },
  async getAndDelete(key) {
    const storage = await authStorage();
    return await storage.getAndDelete(key);
  },
  async increment(key, ttl) {
    const storage = await authStorage();
    return await storage.increment(key, ttl);
  },
} satisfies SecondaryStorage;
