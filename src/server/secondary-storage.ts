import "@tanstack/react-start/server-only";
import type { SecondaryStorage } from "better-auth/db";

export const secondaryStorage = {
  async get(key) {
    const storage = await resolveAuthStorageStub();

    return (await storage.get(key)) ?? null;
  },
  async set(key, value, ttl?: number) {
    const storage = await resolveAuthStorageStub();
    await storage.set(key, value, ttl);
  },
  async delete(key) {
    const storage = await resolveAuthStorageStub();
    await storage.delete(key);
  },
  async getAndDelete(key) {
    const storage = await resolveAuthStorageStub();

    return (await storage.getAndDelete(key)) ?? null;
  },
  async increment(key, ttl) {
    const storage = await resolveAuthStorageStub();

    return await storage.increment(key, ttl);
  },
} satisfies SecondaryStorage;

// Resolve per request. Node also loads the auth config, and RPC stubs cannot cross requests.
export async function resolveAuthStorageStub() {
  const { exports } = await import("cloudflare:workers");

  return exports.AuthStorage.getByName("better-auth");
}
