import { CodeXmlIcon, StarIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { buttonVariants } from "#/components/ui/button.tsx";
import { Separator } from "#/components/ui/separator.tsx";
import { AuthButton } from "#/features/auth/components/auth-button.tsx";
import { SyncButton } from "#/features/stars/components/sync-button.tsx";

interface HeaderProps {
  isPending: boolean;
  user?: { name: string };
  syncOptions: ComponentProps<typeof SyncButton>["options"];
}

export function Header({ isPending, user, syncOptions }: HeaderProps) {
  return (
    <header className="border-border flex flex-col gap-6 border-b pb-6 md:flex-row md:items-end md:justify-between">
      <div className="flex max-w-2xl flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-3">
          <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            <StarIcon aria-hidden="true" className="text-primary size-7" />
            Hoshino
          </h1>
          <a
            aria-label="Hoshino source repository on GitHub"
            className={buttonVariants({
              className: "min-h-11",
              variant: "ghost",
            })}
            href="https://github.com/fellipeutaka/hoshino"
            rel="noreferrer"
            target="_blank"
          >
            <CodeXmlIcon aria-hidden="true" />
            GitHub
          </a>
        </div>
        <p className="text-muted-foreground max-w-prose">
          Your starred repositories, organized for the next thing you need to
          build.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!isPending && <AuthButton user={user} />}
        {user && (
          <>
            <Separator className="hidden h-5 md:block" orientation="vertical" />
            <SyncButton options={syncOptions} />
          </>
        )}
      </div>
    </header>
  );
}
