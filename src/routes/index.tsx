import { createFileRoute, Link } from "@tanstack/react-router";
import { Activity } from "react";

import { buttonVariants } from "#/components/ui/button.tsx";
import { Separator } from "#/components/ui/separator.tsx";
import { AuthButton } from "#/features/auth/components/auth-button.tsx";
import { DeleteAccount } from "#/features/auth/components/delete-account.tsx";
import { SessionCheckError } from "#/features/auth/components/session-check-error.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import { StarList } from "#/features/stars/components/star-list.tsx";
import { SyncButton } from "#/features/stars/components/sync-button.tsx";
import { starsSyncMutationOptions } from "#/features/stars/queries.ts";
import { pageMetadata, publicOrigin } from "#/lib/page-metadata.ts";

export const Route = createFileRoute("/")({
  component: Home,
  loader: () => publicOrigin(),
  head: ({ loaderData }) =>
    pageMetadata(loaderData, {
      path: "/",
      title: "Hoshino — Search, tag and filter your GitHub stars",
      description:
        "Search your GitHub stars, tag repositories and combine filters for owner, language and repository type.",
    }),
});

function Home() {
  const { user, retainedUserId, sessionId, isPending, retry, scriptPending } =
    useSession();

  return (
    <main className="mx-auto flex min-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full max-w-6xl flex-col gap-12 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <header className="border-border flex flex-col gap-6 border-b pb-6 md:flex-row md:items-end md:justify-between">
        <div className="flex max-w-2xl flex-col gap-3">
          <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            <span
              aria-hidden="true"
              className="bg-primary size-7 shrink-0 mask-[url(/favicon.svg)]"
            />
            Hoshino
          </h1>
          <p className="text-muted-foreground max-w-prose">
            Your starred repositories, organized for the next thing you need to
            build.
          </p>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <a
            aria-label="Hoshino source repository on GitHub"
            className={buttonVariants({
              className: "min-h-11",
              variant: "link",
            })}
            href="https://github.com/fellipeutaka/hoshino"
            rel="noreferrer"
            target="_blank"
          >
            GitHub
          </a>
          <Link
            className={buttonVariants({
              className: "min-h-11",
              variant: "link",
            })}
            reloadDocument={scriptPending}
            to="/privacy"
          >
            Privacy policy
          </Link>
          {!isPending && <AuthButton user={user} />}
          {!isPending && user && (
            <Separator className="hidden h-5 md:block" orientation="vertical" />
          )}
          {retainedUserId && (
            <SyncButton
              key={retainedUserId}
              hidden={isPending || !user}
              options={starsSyncMutationOptions()}
            />
          )}
        </div>
      </header>

      {!isPending && retry && <SessionCheckError retry={retry} />}
      {user && (
        <Activity mode={isPending ? "hidden" : "visible"}>
          <StarList key={user.id} />
        </Activity>
      )}
      {!isPending && user && sessionId && (
        <footer className="text-muted-foreground flex justify-end border-t pt-4">
          <DeleteAccount
            key={sessionId}
            name={user.name}
            sessionId={sessionId}
          />
        </footer>
      )}
    </main>
  );
}
