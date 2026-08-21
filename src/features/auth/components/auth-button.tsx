import { authClient } from "#/lib/auth-client.ts";

function handleSignOut() {
  void authClient.signOut();
}

function handleSignIn() {
  void authClient.signIn.social({
    provider: "github",
    callbackURL: "/",
  });
}

export function AuthButton() {
  const { data: session, isPending } = authClient.useSession();

  if (isPending) {
    return null;
  }

  if (session) {
    return (
      <button onClick={handleSignOut} type="button">
        Sign out ({session.user.name})
      </button>
    );
  }

  return (
    <button onClick={handleSignIn} type="button">
      Sign in with GitHub
    </button>
  );
}
