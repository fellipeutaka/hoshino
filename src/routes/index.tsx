import { createFileRoute } from "@tanstack/react-router";

import { AuthButton } from "#/features/auth/components/auth-button.tsx";
import { StarList } from "#/features/stars/components/star-list.tsx";
import { SyncButton } from "#/features/stars/components/sync-button.tsx";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <div className="p-8">
      <div className="mt-4">
        <AuthButton />
      </div>
      <div className="mt-8">
        <SyncButton />
      </div>
      <div className="mt-8">
        <StarList />
      </div>
    </div>
  );
}
