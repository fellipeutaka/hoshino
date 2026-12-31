import { Select } from "@hamur/ui-react/select";
import { CheckIcon, ChevronDownIcon } from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import type { StarSortValue } from "#/features/stars/schemas.ts";

const sortLabels = {
  starred: "Recently starred",
  "stars-desc": "Most stars",
  "stars-asc": "Fewest stars",
  "created-desc": "Newest on GitHub",
  "created-asc": "Oldest on GitHub",
} satisfies Record<StarSortValue, string>;

interface StarSortProps {
  value: StarSortValue;
  onValueChange: (value: StarSortValue) => void;
}

export function StarSort({ value, onValueChange }: StarSortProps) {
  return (
    <div className="flex items-center gap-1.5">
      <Select.Root<StarSortValue>
        items={sortLabels}
        onValueChange={(next) => {
          if (next !== null) {
            onValueChange(next);
          }
        }}
        value={value}
      >
        <Select.Label className="text-muted-foreground text-xs font-normal">
          Sort by
        </Select.Label>
        <Select.Trigger
          render={
            <Button
              className="gap-1.5 font-medium"
              size="sm"
              type="button"
              variant="outline"
            />
          }
        >
          <Select.Value />
          <ChevronDownIcon
            aria-hidden="true"
            className="text-muted-foreground size-3.5"
          />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner
            align="end"
            alignItemWithTrigger={false}
            className="isolate z-50"
            sideOffset={6}
          >
            <Select.Popup className="hoshino-popover-popup bg-popover text-popover-foreground ring-foreground/10 max-h-(--available-height) min-w-44 overflow-y-auto rounded-xl p-1 shadow-md ring-1">
              <Select.List>
                {Object.entries(sortLabels).map(([key, label]) => (
                  <Select.Item
                    className="data-highlighted:bg-accent data-highlighted:text-accent-foreground touch:min-h-11 flex cursor-default items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-hidden select-none"
                    key={key}
                    value={key}
                  >
                    <Select.ItemText>{label}</Select.ItemText>
                    <Select.ItemIndicator>
                      <CheckIcon aria-hidden="true" className="size-4" />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
