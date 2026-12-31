import { AlertDialog } from "@hamur/ui-react/alert-dialog";
import { useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { toast } from "#/components/ui/toast.tsx";
import {
  invalidateSession,
  signInWithGitHub,
} from "#/features/auth/lib/session.ts";
import { authClient } from "#/lib/auth-client.ts";
import { cn } from "#/lib/cva";

interface DeleteAccountProps {
  name: string;
  sessionId: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  triggerClassName?: string;
}

export function DeleteAccount({
  name,
  sessionId,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  triggerClassName,
}: DeleteAccountProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const [phase, setPhase] = useState<"ready" | "pending" | "sign-in" | "error">(
    "ready"
  );

  const pending = phase === "pending";

  function setOpen(next: boolean) {
    if (!isControlled) {
      setUncontrolledOpen(next);
    }

    onOpenChange?.(next);
  }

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

      const signedOut =
        error?.status === 401 || error?.code === "SIGN_IN_TO_RETRY";

      if (!signedOut && data?.success !== true) {
        setPhase(error?.status === 403 ? "sign-in" : "error");

        return;
      }

      setOpen(false);
      invalidateSession();
      toast.add(
        signedOut
          ? {
              type: "warning",
              title:
                "We could not confirm deletion. Sign in again to check your account and retry if needed.",
            }
          : { type: "success", title: "Your Hoshino account was deleted." }
      );
    } catch {
      setPhase("error");
    }
  }

  return (
    <AlertDialog.Root
      onOpenChange={(next) => {
        if (!pending) {
          setPhase("ready");
          setOpen(next);
        }
      }}
      open={open}
    >
      {!hideTrigger && (
        <AlertDialog.Trigger
          render={
            <Button
              className={cn(triggerClassName)}
              size="sm"
              variant="ghost"
            />
          }
        >
          Delete account
        </AlertDialog.Trigger>
      )}
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="hoshino-dialog-backdrop bg-foreground/50 fixed inset-0 z-40" />
        <AlertDialog.Popup
          className="hoshino-dialog-popup bg-background text-foreground fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[min(28rem,calc(100%-2rem))] -translate-1/2 flex-col gap-4 overflow-y-auto rounded-xl border p-6 shadow-lg"
          initialFocus={cancel}
        >
          <AlertDialog.Title className="text-lg font-semibold">
            Delete your Hoshino account?
          </AlertDialog.Title>
          <AlertDialog.Description className="text-foreground text-sm">
            This permanently deletes the Hoshino profile for {name}, stored
            GitHub credentials, synced repositories, private tags and
            assignments. You’ll be signed out on every device. Signing in again
            starts an empty library.
          </AlertDialog.Description>
          <p className="text-foreground text-sm">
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
              <Button onClick={signInWithGitHub} type="button">
                Sign in again with GitHub
              </Button>
            ) : (
              <Button
                disabled={pending}
                onClick={() => {
                  void confirm();
                }}
                type="button"
                variant="destructive"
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
