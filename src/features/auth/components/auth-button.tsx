import { authClient } from "#/lib/auth-client.ts";

export function AuthButton() {
  const { data: session, isPending } = authClient.useSession();

  if (isPending) {
    return null;
  }

  if (session) {
    return (
      <button onClick={() => authClient.signOut()} type="button">
        Sign out ({session.user.name})
      </button>
    );
  }

  return (
    <button
      onClick={() =>
        authClient.signIn.social({
          provider: "github",
          callbackURL: "/",
        })
      }
      type="button"
    >
      Sign in with GitHub
    </button>
  );
}
