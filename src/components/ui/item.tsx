import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type { VariantProps } from "cva";

import { Separator } from "#/components/ui/separator.tsx";
import { cn } from "#/lib/cva";

import { itemVariants, itemMediaVariants } from "./item-variants.ts";

export interface ItemGroupProps extends React.ComponentProps<"div"> {}

export function ItemGroup({ className, ...props }: ItemGroupProps) {
  return (
    <div
      // ItemGroup intentionally preserves the composable shadcn wrapper API.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="list"
      data-slot="item-group"
      className={cn(
        "group/item-group flex w-full flex-col gap-4 has-data-[size=sm]:gap-2.5 has-data-[size=xs]:gap-2",
        className
      )}
      {...props}
    />
  );
}

export interface ItemSeparatorProps extends React.ComponentProps<
  typeof Separator
> {}

export function ItemSeparator({ className, ...props }: ItemSeparatorProps) {
  return (
    <Separator
      data-slot="item-separator"
      orientation="horizontal"
      className={cn("my-2", className)}
      {...props}
    />
  );
}

export interface ItemProps
  extends useRender.ComponentProps<"div">, VariantProps<typeof itemVariants> {}

// oxlint-disable-next-line react-doctor/only-export-components -- Base UI useRender returns the rendered element without JSX.
export function Item({
  className,
  variant = "default",
  size = "default",
  render,
  ...props
}: ItemProps) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: itemVariants({ variant, size, className }),
      },
      props
    ),
    render,
    state: {
      slot: "item",
      variant,
      size,
    },
  });
}

export interface ItemMediaProps
  extends React.ComponentProps<"div">, VariantProps<typeof itemMediaVariants> {}

export function ItemMedia({
  className,
  variant = "default",
  ...props
}: ItemMediaProps) {
  return (
    <div
      data-slot="item-media"
      data-variant={variant}
      className={itemMediaVariants({ variant, className })}
      {...props}
    />
  );
}

export interface ItemContentProps extends React.ComponentProps<"div"> {}

export function ItemContent({ className, ...props }: ItemContentProps) {
  return (
    <div
      data-slot="item-content"
      className={cn(
        "flex flex-1 flex-col gap-1 group-data-[size=xs]/item:gap-0 [&+[data-slot=item-content]]:flex-none",
        className
      )}
      {...props}
    />
  );
}

export interface ItemTitleProps extends React.ComponentProps<"div"> {}

export function ItemTitle({ className, ...props }: ItemTitleProps) {
  return (
    <div
      data-slot="item-title"
      className={cn(
        "line-clamp-1 flex w-fit items-center gap-2 text-sm leading-snug font-medium underline-offset-4",
        className
      )}
      {...props}
    />
  );
}

export interface ItemDescriptionProps extends React.ComponentProps<"p"> {}

export function ItemDescription({ className, ...props }: ItemDescriptionProps) {
  return (
    <p
      data-slot="item-description"
      className={cn(
        "text-muted-foreground [&>a:hover]:text-primary line-clamp-2 text-left text-sm leading-normal font-normal group-data-[size=xs]/item:text-xs [&>a]:underline [&>a]:underline-offset-4",
        className
      )}
      {...props}
    />
  );
}

export interface ItemActionsProps extends React.ComponentProps<"div"> {}

export function ItemActions({ className, ...props }: ItemActionsProps) {
  return (
    <div
      data-slot="item-actions"
      className={cn("flex items-center gap-2", className)}
      {...props}
    />
  );
}

export interface ItemHeaderProps extends React.ComponentProps<"div"> {}

export function ItemHeader({ className, ...props }: ItemHeaderProps) {
  return (
    <div
      data-slot="item-header"
      className={cn(
        "flex basis-full items-center justify-between gap-2",
        className
      )}
      {...props}
    />
  );
}

export interface ItemFooterProps extends React.ComponentProps<"div"> {}

export function ItemFooter({ className, ...props }: ItemFooterProps) {
  return (
    <div
      data-slot="item-footer"
      className={cn(
        "flex basis-full items-center justify-between gap-2",
        className
      )}
      {...props}
    />
  );
}
