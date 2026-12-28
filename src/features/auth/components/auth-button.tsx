import { LogInIcon, LogOutIcon } from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import {
  invalidateSession,
  signInWithGitHub,
} from "#/features/auth/lib/session.ts";
import { authClient } from "#/lib/auth-client.ts";

function handleSignOut() {
  void authClient.signOut({
    // invalidateSession also signals other tabs and cancels pending session checks.
    fetchOptions: { disableSignal: true, onSuccess: invalidateSession },
  });
}

export function AuthButton({ user }: { user?: { name: string } }) {
  if (user) {
    return (
      <Button
        className="h-auto min-h-7 max-w-full whitespace-normal"
        onClick={handleSignOut}
        size="sm"
        type="button"
        variant="outline"
      >
        <LogOutIcon aria-hidden="true" data-icon="inline-start" />
        <span className="min-w-0 wrap-anywhere">Sign out ({user.name})</span>
      </Button>
    );
  }

  return (
    <Button
      className="min-h-11"
      onClick={signInWithGitHub}
      size="lg"
      type="button"
    >
      <LogInIcon aria-hidden="true" data-icon="inline-start" />
      Sign in with GitHub
    </Button>
  );
}
