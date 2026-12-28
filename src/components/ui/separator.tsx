import { Separator as SeparatorPrimitive } from "@hamur/ui-react/separator";

import { cn } from "#/lib/cva";

export interface SeparatorProps extends SeparatorPrimitive.Props {}

export function Separator({
  className,
  orientation = "horizontal",
  ...props
}: SeparatorProps) {
  return (
    <SeparatorPrimitive
      data-slot="separator"
      orientation={orientation}
      className={cn(
        "bg-border shrink-0 data-horizontal:h-px data-horizontal:w-full data-vertical:w-px data-vertical:self-stretch",
        className
      )}
      {...props}
    />
  );
}
