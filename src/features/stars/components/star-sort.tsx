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
    <div className="flex flex-wrap items-center gap-2">
      <Select.Root<StarSortValue>
        items={sortLabels}
        onValueChange={(next) => {
          if (next !== null) {
            onValueChange(next);
          }
        }}
        value={value}
      >
        <Select.Label className="text-sm font-medium">Sort by</Select.Label>
        <Select.Trigger
          render={
            <Button
              className="w-44 justify-between"
              type="button"
              variant="outline"
            />
          }
        >
          <Select.Value />
          <ChevronDownIcon
            aria-hidden="true"
            className="text-muted-foreground"
          />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner
            align="end"
            alignItemWithTrigger={false}
            className="isolate z-50"
            sideOffset={6}
          >
            <Select.Popup className="bg-popover text-popover-foreground ring-foreground/10 max-h-(--available-height) min-w-(--anchor-width) overflow-y-auto rounded-lg p-1 shadow-md ring-1">
              <Select.List>
                {Object.entries(sortLabels).map(([key, label]) => (
                  <Select.Item
                    className="data-highlighted:bg-accent data-highlighted:text-accent-foreground touch:min-h-11 flex cursor-default items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm outline-hidden select-none"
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
