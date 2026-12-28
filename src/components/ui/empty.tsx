import type { VariantProps } from "cva";

import { cn } from "#/lib/cva";

import { emptyMediaVariants } from "./empty-variants.ts";

export interface EmptyProps extends React.ComponentProps<"div"> {}

export function Empty({ className, ...props }: EmptyProps) {
  return (
    <div
      data-slot="empty"
      className={cn(
        "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-xl border-dashed p-6 text-center text-balance",
        className
      )}
      {...props}
    />
  );
}

export interface EmptyHeaderProps extends React.ComponentProps<"div"> {}

export function EmptyHeader({ className, ...props }: EmptyHeaderProps) {
  return (
    <div
      data-slot="empty-header"
      className={cn("flex max-w-sm flex-col items-center gap-2", className)}
      {...props}
    />
  );
}

export interface EmptyMediaProps
  extends
    React.ComponentProps<"div">,
    VariantProps<typeof emptyMediaVariants> {}

export function EmptyMedia({
  className,
  variant = "default",
  ...props
}: EmptyMediaProps) {
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      className={emptyMediaVariants({ variant, className })}
      {...props}
    />
  );
}

export interface EmptyTitleProps extends React.ComponentProps<"div"> {}

export function EmptyTitle({ className, ...props }: EmptyTitleProps) {
  return (
    <div
      data-slot="empty-title"
      className={cn("text-sm font-medium tracking-tight", className)}
      {...props}
    />
  );
}

export interface EmptyDescriptionProps extends React.ComponentProps<"p"> {}

export function EmptyDescription({
  className,
  ...props
}: EmptyDescriptionProps) {
  return (
    <div
      data-slot="empty-description"
      className={cn(
        "text-muted-foreground [&>a:hover]:text-primary text-sm/relaxed [&>a]:underline [&>a]:underline-offset-4",
        className
      )}
      {...props}
    />
  );
}

export interface EmptyContentProps extends React.ComponentProps<"div"> {}

export function EmptyContent({ className, ...props }: EmptyContentProps) {
  return (
    <div
      data-slot="empty-content"
      className={cn(
        "flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 text-sm text-balance",
        className
      )}
      {...props}
    />
  );
}
