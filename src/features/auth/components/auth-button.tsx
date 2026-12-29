import { LogInIcon, LogOutIcon } from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import { signInWithGitHub, signOut } from "#/features/auth/lib/session.ts";

export function AuthButton({ user }: { user?: { name: string } }) {
  if (user) {
    return (
      <Button
        className="h-auto min-h-7 max-w-full whitespace-normal"
        onClick={signOut}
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
