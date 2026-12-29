import { cleanStores } from "nanostores";

export async function cleanSessionStore() {
  // Wait until the suite has installed its fetch stub before loading the client.
  const { authClient } = await import("#/lib/auth-client.ts");

  // The delayed unmount would remove browser listeners after jsdom is gone.
  cleanStores(authClient.$store.atoms.session);
}
