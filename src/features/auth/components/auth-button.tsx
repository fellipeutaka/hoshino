import { LogInIcon, LogOutIcon } from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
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

export function AuthButton({ user }: { user?: { name: string } }) {
  if (user) {
    return (
      <Button onClick={handleSignOut} size="sm" type="button" variant="outline">
        <LogOutIcon aria-hidden="true" data-icon="inline-start" />
        Sign out ({user.name})
      </Button>
    );
  }

  return (
    <Button onClick={handleSignIn} size="sm" type="button">
      <LogInIcon aria-hidden="true" data-icon="inline-start" />
      Sign in with GitHub
    </Button>
  );
}
