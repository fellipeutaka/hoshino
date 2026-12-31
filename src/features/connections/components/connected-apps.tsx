import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon, LogInIcon } from "lucide-react";

import { Button, buttonVariants } from "#/components/ui/button.tsx";
import { SessionCheckError } from "#/features/auth/components/session-check-error.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import { signInAndReturn } from "#/features/auth/lib/session.ts";

import { ActivityList } from "./activity-list.tsx";
import { ConnectionList } from "./connection-list.tsx";
import { SetupInstructions } from "./setup-instructions.tsx";

export function ConnectedApps({ endpoint }: { endpoint: string | null }) {
  const { user, retainedUserId, sessionId, isPending, retry } = useSession();

  const checking = isPending && (
    <output className="text-muted-foreground">Checking your session…</output>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-border bg-background border-b">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-4 sm:gap-6">
            <Link
              className="focus-visible:ring-ring flex shrink-0 items-center gap-2 rounded-sm text-base font-semibold tracking-tight outline-none focus-visible:ring-2"
              to="/"
            >
              <span
                aria-hidden="true"
                className="bg-primary size-5 shrink-0 mask-[url(/favicon.svg)]"
              />
              <span>Hoshino</span>
            </Link>
            <nav aria-label="Primary" className="flex items-center gap-1">
              <Link
                className="text-muted-foreground hover:text-foreground rounded-md px-2.5 py-1.5 text-sm transition-colors"
                to="/"
              >
                Library
              </Link>
              <Link
                aria-current="page"
                className="bg-accent text-foreground rounded-md px-2.5 py-1.5 text-sm font-medium"
                to="/settings/connections"
              >
                Connected apps
              </Link>
            </nav>
          </div>
          <Link
            className={buttonVariants({
              size: "sm",
              variant: "ghost",
            })}
            to="/privacy"
          >
            Privacy policy
          </Link>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-10 px-4 py-6 sm:px-6 lg:py-10">
        <div className="border-border flex flex-col items-start gap-3 border-b pb-6">
          <Link
            className={buttonVariants({
              className: "-ml-2.5 min-h-9",
              size: "sm",
              variant: "link",
            })}
            to="/"
          >
            <ArrowLeftIcon aria-hidden="true" data-icon="inline-start" />
            Back to your library
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Connected apps
          </h1>
          <p className="text-muted-foreground max-w-prose text-sm">
            {endpoint
              ? "Let an agent search the repositories you starred, and choose what each one can access."
              : "Agent access is paused. You can still revoke connections and undo changes. Unexpired connections will resume when access returns."}
          </p>
        </div>
        {!isPending && retry && <SessionCheckError retry={retry} />}
        {!retainedUserId && checking}
        {!isPending && !retry && !user && (
          <div className="flex flex-col items-start gap-4">
            <p>Sign in to manage your connections.</p>
            <Button
              className="min-h-11"
              onClick={signInAndReturn}
              size="lg"
              type="button"
            >
              <LogInIcon aria-hidden="true" data-icon="inline-start" />
              Sign in with GitHub
            </Button>
          </div>
        )}
        {/* Setup shows nothing private, so it stays while the session is checked. */}
        {retainedUserId && (
          <>
            {endpoint && (
              <section className="space-y-4">
                <h2 className="text-xl font-semibold tracking-tight">
                  Connect an agent
                </h2>
                <SetupInstructions endpoint={endpoint} />
                <h3 className="font-medium">If something is missing</h3>
                <ul className="max-w-prose list-disc space-y-2 pl-5">
                  <li>
                    Hoshino limits how much an agent can read or change. One
                    that starts over the limit has no Hoshino tools and does not
                    say why. Wait a minute, then start a new session. A daily
                    limit can take up to 24 hours to reset.
                  </li>
                  <li>
                    If the agent still has no tools, sign in again from its
                    client.
                  </li>
                  <li>
                    Agents read your last sync and cannot start one. If results
                    look old, sync your library, then ask again.
                  </li>
                </ul>
              </section>
            )}
            <section className="space-y-4">
              <h2 className="text-xl font-semibold tracking-tight">
                Your connections
              </h2>
              <div className="max-w-prose space-y-2">
                <p>
                  Signing out of Hoshino does not disconnect an agent. Revoke
                  its access here instead. An agent also loses access after 90
                  days without use.
                </p>
                <p className="text-muted-foreground text-sm">
                  Clients choose their own names. Last use can be up to 15
                  minutes behind.
                </p>
              </div>
              {checking}
              {!isPending && user && sessionId && (
                <ConnectionList key={sessionId} sessionId={sessionId} />
              )}
            </section>
            <section className="space-y-4">
              <h2 className="text-xl font-semibold tracking-tight">Activity</h2>
              <p className="max-w-prose">
                Review what agents changed and undo it within 30 days, even
                after you revoke their access. Undo never discards an edit made
                since.
              </p>
              {!isPending && user && sessionId && (
                <ActivityList key={sessionId} sessionId={sessionId} />
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
