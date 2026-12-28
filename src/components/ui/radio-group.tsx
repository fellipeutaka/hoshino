import { Radio as RadioPrimitive } from "@hamur/ui-react/radio";
import type { RadioGroup as RadioGroupPrimitive } from "@hamur/ui-react/radio-group";

import { cn } from "#/lib/cva";

export interface RadioGroupProps<
  Value,
> extends RadioGroupPrimitive.Props<Value> {}

export { RadioGroup } from "@hamur/ui-react/radio-group";

export interface RadioGroupItemProps extends RadioPrimitive.Root.Props {}

export function RadioGroupItem({ className, ...props }: RadioGroupItemProps) {
  return (
    <RadioPrimitive.Root
      className={cn(
        "border-input bg-background text-primary data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground focus-visible:border-ring focus-visible:ring-ring/50 flex size-4 shrink-0 items-center justify-center rounded-full border shadow-xs transition-colors outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50",
        className
      )}
      data-slot="radio-group-item"
      {...props}
    >
      <RadioPrimitive.Indicator className="flex items-center justify-center before:size-2 before:rounded-full before:bg-current data-unchecked:hidden" />
    </RadioPrimitive.Root>
  );
}
