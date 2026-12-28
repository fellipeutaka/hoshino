import { createFileRoute, Link } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";

import { buttonVariants } from "#/components/ui/button.tsx";
import { Separator } from "#/components/ui/separator.tsx";
import { env } from "#/config/env.ts";
import { AuthButton } from "#/features/auth/components/auth-button.tsx";
import { DeleteAccount } from "#/features/auth/components/delete-account.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import { StarList } from "#/features/stars/components/star-list.tsx";
import { SyncButton } from "#/features/stars/components/sync-button.tsx";
import { starsSyncMutationOptions } from "#/features/stars/queries.ts";

const publicOrigin = createIsomorphicFn()
  .server(() => new URL(env.BETTER_AUTH_URL).origin)
  .client(() => {
    // A loader refresh can run on an alias of the server-rendered home.
    const canonical = document.head.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]'
    );

    return new URL(canonical?.href ?? window.location.href).origin;
  });

export const Route = createFileRoute("/")({
  component: Home,
  loader: () => publicOrigin(),
  head: ({ loaderData: origin }) => {
    const title = "Hoshino — Search, tag and filter your GitHub stars";

    const description =
      "Search your GitHub stars, tag repositories and combine filters for owner, language and repository type.";

    const url = `${origin}/`;
    const image = `${origin}/social-preview.png`;

    const alt =
      "Hoshino’s white comet and wordmark above “Filter your GitHub stars by owner + language + type” on a dark background.";

    return {
      links: [{ rel: "canonical", href: url }],
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { property: "og:url", content: url },
        { property: "og:image", content: image },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { property: "og:image:alt", content: alt },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        { name: "twitter:image", content: image },
        { name: "twitter:image:alt", content: alt },
      ],
    };
  },
});

function Home() {
  const { user, sessionId, isPending } = useSession();

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-12 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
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

        <div className="flex flex-wrap items-center gap-2">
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
            to="/privacy"
          >
            Privacy policy
          </Link>
          {!isPending && <AuthButton user={user} />}
          {user && (
            <>
              <Separator
                className="hidden h-5 md:block"
                orientation="vertical"
              />
              <SyncButton key={user.id} options={starsSyncMutationOptions()} />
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
