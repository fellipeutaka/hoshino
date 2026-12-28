import { AlertDialog } from "@hamur/ui-react/alert-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { getGlobalBroadcastChannel } from "better-auth/client";
import { useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { authClient } from "#/lib/auth-client.ts";

interface DeleteAccountProps {
  name: string;
  sessionId: string;
}

export function DeleteAccount({ name, sessionId }: DeleteAccountProps) {
  const cancel = useRef<HTMLButtonElement>(null);

  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const [phase, setPhase] = useState<"ready" | "pending" | "sign-in" | "error">(
    "ready"
  );

  const pending = phase === "pending";

  async function confirm() {
    setPhase("pending");

    try {
      const { data, error } = await authClient.$fetch<
        { success: boolean },
        { code: string }
      >("/delete-account", {
        method: "POST",
        body: { sessionId },
      });

      if (
        error?.status === 401 ||
        error?.status === 403 ||
        error?.code === "SIGN_IN_TO_RETRY"
      ) {
        setPhase("sign-in");

        return;
      }

      if (data?.success !== true) {
        setPhase("error");

        return;
      }

      setOpen(false);
      queryClient.clear();
      const { session } = authClient.$store.atoms;
      session.set({ ...session.get(), data: null, isPending: false });
      authClient.$store.notify("$sessionSignal");
      getGlobalBroadcastChannel().post({
        event: "session",
        data: { trigger: "signout" },
        clientId: crypto.randomUUID(),
      });
      toast.add({
        type: "success",
        title: "Your Hoshino account was deleted.",
      });
    } catch {
      setPhase("error");
    }
  }

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!pending) {
          setPhase("ready");
          setOpen(next);
        }
      }}
    >
      <AlertDialog.Trigger render={<Button variant="ghost" size="sm" />}>
        Delete account
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
        <AlertDialog.Popup
          className="bg-background text-foreground fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[min(28rem,calc(100%-2rem))] -translate-1/2 flex-col gap-4 overflow-y-auto rounded-xl border p-6 shadow-lg"
          initialFocus={cancel}
        >
          <AlertDialog.Title className="text-lg font-semibold">
            Delete your Hoshino account?
          </AlertDialog.Title>
          <AlertDialog.Description className="text-muted-foreground text-sm">
            This permanently deletes the Hoshino profile for {name}, stored
            GitHub credentials, synced repositories, private tags and
            assignments. You’ll be signed out on every device. Signing in again
            starts an empty library.
          </AlertDialog.Description>
          <p className="text-muted-foreground text-sm">
            Your GitHub account, repositories and stars stay unchanged. To
            revoke access, open{" "}
            <a
              className="text-foreground underline"
              href="https://github.com/settings/applications"
              rel="noreferrer"
              target="_blank"
            >
              GitHub’s authorized OAuth apps
            </a>{" "}
            and revoke Hoshino.
          </p>
          {phase === "error" && (
            <p className="text-destructive text-sm" role="alert">
              We could not confirm deletion. Try again or sign in to check your
              account.
            </p>
          )}
          {phase === "sign-in" && (
            <p className="text-sm" role="alert">
              Sign in again with GitHub, then confirm deletion within five
              minutes.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialog.Close
              disabled={pending}
              ref={cancel}
              render={<Button variant="outline" />}
            >
              Cancel
            </AlertDialog.Close>
            {phase === "sign-in" ? (
              <Button
                type="button"
                onClick={() => {
                  void authClient.signIn.social({
                    provider: "github",
                    callbackURL: "/",
                  });
                }}
              >
                Sign in again with GitHub
              </Button>
            ) : (
              <Button
                disabled={pending}
                onClick={() => {
                  void confirm();
                }}
                variant="destructive"
                type="button"
              >
                {pending ? "Deleting…" : "Permanently delete account"}
              </Button>
            )}
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
