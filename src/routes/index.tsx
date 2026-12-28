import { createFileRoute } from "@tanstack/react-router";

import { useSession } from "#/features/auth/hooks/use-session.ts";
import { StarList } from "#/features/stars/components/star-list.tsx";
import { starsSyncMutationOptions } from "#/features/stars/queries.ts";
import { Header } from "#/shared/components/header.tsx";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const { user, isPending } = useSession();

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-12 px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
      <Header
        isPending={isPending}
        syncOptions={starsSyncMutationOptions()}
        user={user}
      />

      {user && <StarList key={user.id} />}
    </main>
  );
}
