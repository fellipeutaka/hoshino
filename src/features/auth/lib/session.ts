import { getGlobalBroadcastChannel } from "better-auth/client";

import { authClient } from "#/lib/auth-client.ts";

export function signInWithGitHub() {
  void authClient.signIn.social({
    provider: "github",
    callbackURL: "/",
  });
}

/** Sign in without losing the current page. */
export function signInAndReturn() {
  void authClient.signIn.social({
    provider: "github",
    callbackURL: window.location.href,
  });
}

/** Ask the server who is signed in, as every open useSession does on return. */
export function recheckSession() {
  authClient.$store.notify("$sessionSignal");
}

export function signOut() {
  void authClient.signOut({
    // invalidateSession also signals other tabs and cancels pending session checks.
    fetchOptions: { disableSignal: true, onSuccess: invalidateSession },
  });
}

export function invalidateSession() {
  // useSession clears private queries synchronously on the identity change,
  // even if the subsequent session refresh cannot reach the server.
  const { session } = authClient.$store.atoms;
  session.set({ ...session.get(), data: null, isPending: false });
  authClient.$store.notify("$sessionSignal");
  getGlobalBroadcastChannel().post({
    event: "session",
    data: { trigger: "signout" },
    clientId: crypto.randomUUID(),
  });
}
