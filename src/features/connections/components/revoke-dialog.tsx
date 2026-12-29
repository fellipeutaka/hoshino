import { AlertDialog } from "@hamur/ui-react/alert-dialog";
import { useRef } from "react";

import { Button } from "#/components/ui/button.tsx";
import { UtcTime } from "#/components/utc-time.tsx";

interface RevokeDialogProps {
  connection: { clientName: string; connectedAt: Date };
  open: boolean;
  pending: boolean;
  failed: boolean;
  finalFocus: AlertDialog.Popup.Props["finalFocus"];
  onClose: () => void;
  onConfirm: () => void;
}

export function RevokeDialog({
  connection,
  open,
  pending,
  failed,
  finalFocus,
  onClose,
  onConfirm,
}: RevokeDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null);

  return (
    <AlertDialog.Root
      onOpenChange={(next) => {
        if (!next && !pending) {
          onClose();
        }
      }}
      open={open}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="bg-foreground/50 fixed inset-0 z-40" />
        <AlertDialog.Popup
          className="bg-background text-foreground fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[min(28rem,calc(100%-2rem))] -translate-1/2 flex-col gap-4 overflow-y-auto rounded-xl border p-6 shadow-lg"
          finalFocus={finalFocus}
          initialFocus={cancel}
        >
          <AlertDialog.Title className="text-lg font-semibold wrap-anywhere">
            Revoke access for {connection.clientName}?
          </AlertDialog.Title>
          <AlertDialog.Description className="text-foreground text-sm">
            This ends the connection from{" "}
            <UtcTime precise value={connection.connectedAt} />. Its next request
            fails and it cannot renew access. Other connections keep working,
            and you stay signed in to Hoshino.
          </AlertDialog.Description>
          <p className="text-sm">
            The client may keep copies of what it already read. Hoshino cannot
            delete them. To connect it again, you have to approve it again.
          </p>
          {failed && (
            <p className="text-destructive text-sm" role="alert">
              Could not revoke access. The agent may still be connected. Try
              again.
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
            <Button
              disabled={pending}
              onClick={onConfirm}
              type="button"
              variant="destructive"
            >
              {pending ? "Revoking…" : "Revoke access"}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
