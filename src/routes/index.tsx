import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { DownloadIcon } from "lucide-react";
import { Activity, useState } from "react";

import { Separator } from "#/components/ui/separator.tsx";
import { AccountMenu } from "#/features/auth/components/account-menu.tsx";
import { AuthButton } from "#/features/auth/components/auth-button.tsx";
import { DeleteAccount } from "#/features/auth/components/delete-account.tsx";
import { SessionCheckError } from "#/features/auth/components/session-check-error.tsx";
import { SignedOutHome } from "#/features/auth/components/signed-out-home.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import { DemoLibrary } from "#/features/stars/components/demo-library.tsx";
import { StarList } from "#/features/stars/components/star-list.tsx";
import { SyncButton } from "#/features/stars/components/sync-button.tsx";
import { SyncStatus } from "#/features/stars/components/sync-status.tsx";
import {
  starsFacetsQueryOptions,
  starsSyncMutationOptions,
} from "#/features/stars/queries.ts";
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

function HeaderSyncStatus() {
  const facets = useQuery(starsFacetsQueryOptions());

  if (!facets.data) {
    return null;
  }

  return (
    <div className="hidden lg:block">
      <SyncStatus {...facets.data} />
    </div>
  );
}

function Home() {
  const { user, retainedUserId, sessionId, isPending, retry, scriptPending } =
    useSession();

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const signedOut = !isPending && !retainedUserId;
  const verifiedUser = isPending ? undefined : user;

  return (
    <div className="flex min-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] flex-col">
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

            {verifiedUser ? (
              <nav
                aria-label="Primary"
                className="hidden items-center gap-1 sm:flex"
              >
                <Link
                  aria-current="page"
                  className="bg-accent text-foreground rounded-md px-2.5 py-1.5 text-sm font-medium"
                  to="/"
                >
                  Library
                </Link>
                <Link
                  className="text-muted-foreground hover:text-foreground rounded-md px-2.5 py-1.5 text-sm transition-colors"
                  to="/settings/connections"
                >
                  Connected apps
                </Link>
              </nav>
            ) : (
              <nav
                aria-label="Resources"
                className="hidden items-center gap-1 sm:flex"
              >
                <a
                  aria-label="Hoshino source repository on GitHub"
                  className="text-muted-foreground hover:text-foreground rounded-md px-2.5 py-1.5 text-sm transition-colors"
                  href="https://github.com/fellipeutaka/hoshino"
                  rel="noreferrer"
                  target="_blank"
                >
                  GitHub
                </a>
                <Link
                  className="text-muted-foreground hover:text-foreground rounded-md px-2.5 py-1.5 text-sm transition-colors"
                  reloadDocument={scriptPending}
                  to="/privacy"
                >
                  Privacy policy
                </Link>
              </nav>
            )}
          </div>

          <div className="flex min-w-0 items-center gap-2">
            {isPending && (
              <output className="text-muted-foreground text-xs sm:text-sm">
                Checking your session…
              </output>
            )}
            {signedOut && <AuthButton />}
            {verifiedUser && <HeaderSyncStatus />}
            {retainedUserId && (
              <SyncButton
                hidden={!verifiedUser}
                key={retainedUserId}
                options={starsSyncMutationOptions()}
              />
            )}
            {verifiedUser && (
              <AccountMenu
                onDeleteAccount={
                  sessionId
                    ? () => {
                        setDeleteDialogOpen(true);
                      }
                    : undefined
                }
                user={verifiedUser}
              />
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-6 sm:px-6 lg:px-8">
        {!isPending && retry && <SessionCheckError retry={retry} />}
        {signedOut && <SignedOutHome Demo={DemoLibrary} />}
        {user && (
          <Activity mode={isPending ? "hidden" : "visible"}>
            <StarList key={user.id} />
          </Activity>
        )}
      </main>

      <footer className="border-border bg-muted/30 text-muted-foreground mt-auto border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 text-xs sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-foreground inline-flex items-center gap-1.5 font-medium">
              <span
                aria-hidden="true"
                className="bg-primary size-3.5 shrink-0 mask-[url(/favicon.svg)]"
              />
              Hoshino
            </span>
            {verifiedUser && (
              <a
                className="hover:text-foreground focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-sm transition-colors outline-none focus-visible:ring-2"
                download
                href="/api/library/export"
                title="The full library may include private repository details and your tags, even when filters hide them. Keep the file private."
              >
                <DownloadIcon aria-hidden="true" className="size-3.5" />
                Export library (JSON)
              </a>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <a
              aria-label="Hoshino source repository on GitHub"
              className="hover:text-foreground focus-visible:ring-ring rounded-sm transition-colors outline-none focus-visible:ring-2"
              href="https://github.com/fellipeutaka/hoshino"
              rel="noreferrer"
              target="_blank"
            >
              GitHub
            </a>
            <Link
              className="hover:text-foreground focus-visible:ring-ring rounded-sm transition-colors outline-none focus-visible:ring-2"
              reloadDocument={scriptPending}
              to="/privacy"
            >
              Privacy policy
            </Link>
            {verifiedUser && (
              <Link
                className="hover:text-foreground focus-visible:ring-ring rounded-sm transition-colors outline-none focus-visible:ring-2"
                to="/settings/connections"
              >
                Connected apps
              </Link>
            )}
            {verifiedUser && sessionId && (
              <>
                <Separator className="h-3.5" orientation="vertical" />
                <DeleteAccount
                  key={sessionId}
                  name={verifiedUser.name}
                  onOpenChange={setDeleteDialogOpen}
                  open={deleteDialogOpen}
                  sessionId={sessionId}
                  triggerClassName="h-auto px-0 py-0 text-xs font-normal text-muted-foreground hover:bg-transparent hover:text-destructive"
                />
              </>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
