import { Dialog as DialogPrimitive } from "@hamur/ui-react/dialog";

import { cn } from "#/lib/cva";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className,
  children,
  ...props
}: DialogPrimitive.Popup.Props) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop className="hoshino-dialog-backdrop bg-foreground/50 fixed inset-0 z-40" />
      <DialogPrimitive.Popup
        className={cn(
          "hoshino-dialog-popup bg-background text-foreground border-border fixed top-1/2 left-1/2 z-50 flex max-h-[85dvh] w-[min(32rem,calc(100%-2rem))] -translate-1/2 flex-col overflow-hidden rounded-xl border shadow-lg outline-none",
          className
        )}
        data-slot="dialog-content"
        {...props}
      >
        {children}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle({
  className,
  ...props
}: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      className={cn("text-base font-semibold tracking-tight", className)}
      data-slot="dialog-title"
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      className={cn("text-muted-foreground text-xs", className)}
      data-slot="dialog-description"
      {...props}
    />
  );
}
