import { LogInIcon } from "lucide-react";
import { Fragment } from "react";
import type { ReactNode } from "react";

import { Button } from "#/components/ui/button.tsx";
import { SessionCheckError } from "#/features/auth/components/session-check-error.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import { signInAndReturn } from "#/features/auth/lib/session.ts";

interface ReviewPageProps {
  title: string;
  subject: string;
  children: (session: {
    sessionId: string;
    user: { name: string; email: string };
  }) => ReactNode;
  footer?: ReactNode;
}

/** A new session must start with fresh choices, queries and pending answers. */
export function ReviewPage({
  title,
  subject,
  children,
  footer,
}: ReviewPageProps) {
  const { user, sessionId, isPending, retry } = useSession();

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-6 px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      {isPending && (
        <output className="text-muted-foreground">
          Checking your session…
        </output>
      )}
      {!isPending && retry && <SessionCheckError retry={retry} />}
      {!isPending && !retry && !user && (
        <>
          <p>
            Sign in to review {subject}. Hoshino uses the account that is signed
            in to GitHub in this browser.
          </p>
          <Button
            className="min-h-11 self-start"
            onClick={signInAndReturn}
            size="lg"
            type="button"
          >
            <LogInIcon aria-hidden="true" data-icon="inline-start" />
            Sign in with GitHub
          </Button>
        </>
      )}
      {!isPending && user && sessionId && (
        <Fragment key={sessionId}>{children({ sessionId, user })}</Fragment>
      )}
      {footer}
    </main>
  );
}
