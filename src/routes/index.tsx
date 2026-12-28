import { createFileRoute } from "@tanstack/react-router";
import { StarIcon } from "lucide-react";

import { Separator } from "#/components/ui/separator.tsx";
import { AuthButton } from "#/features/auth/components/auth-button.tsx";
import { DeleteAccount } from "#/features/auth/components/delete-account.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import { StarList } from "#/features/stars/components/star-list.tsx";
import { SyncButton } from "#/features/stars/components/sync-button.tsx";
import { starsSyncMutationOptions } from "#/features/stars/queries.ts";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const { user, sessionId, isPending } = useSession();

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-12 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <header className="border-border flex flex-col gap-6 border-b pb-6 md:flex-row md:items-end md:justify-between">
        <div className="flex max-w-2xl flex-col gap-3">
          <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            <StarIcon aria-hidden="true" className="text-primary size-7" />
            Hoshino
          </h1>
          <p className="text-muted-foreground max-w-prose">
            Your starred repositories, organized for the next thing you need to
            build.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isPending && <AuthButton user={user} />}
          {user && (
            <>
              <Separator
                className="hidden h-5 md:block"
                orientation="vertical"
              />
              <SyncButton options={starsSyncMutationOptions()} />
            </>
          )}
        </div>
      </header>

      {user && <StarList key={user.id} />}
      {user && sessionId && (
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
