import { Radio } from "@hamur/ui-react/radio";
import { RadioGroup } from "@hamur/ui-react/radio-group";
import {
  ArchiveIcon,
  BookMarkedIcon,
  Building2Icon,
  ChevronDownIcon,
  FlipHorizontal2Icon,
  GitForkIcon,
  GlobeIcon,
  HeartIcon,
  LayoutTemplateIcon,
  LockKeyholeIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import type {
  RepositoryAttributeFilters,
  RepositoryAttributeKey,
} from "#/features/stars/schemas.ts";
import { cn } from "#/lib/cva";

type AttributeFilterValue = "any" | "only" | "exclude";

export interface AttributeDefinition {
  icon: LucideIcon;
  key: RepositoryAttributeKey;
  label: string;
}

interface AttributeFiltersProps {
  value: RepositoryAttributeFilters;
  onValueChange: (value: RepositoryAttributeFilters) => void;
  defaultOpen?: boolean;
}

// oxlint-disable-next-line react-doctor/only-export-components -- Shared attribute definitions for active filter chips.
export const attributeDefinitions: readonly AttributeDefinition[] = [
  { icon: GlobeIcon, key: "isPublic", label: "Public" },
  { icon: LockKeyholeIcon, key: "isPrivate", label: "Private" },
  { icon: Building2Icon, key: "isInternal", label: "Internal" },
  { icon: GitForkIcon, key: "isFork", label: "Fork" },
  { icon: BookMarkedIcon, key: "isSource", label: "Source" },
  { icon: LayoutTemplateIcon, key: "isTemplate", label: "Template" },
  { icon: FlipHorizontal2Icon, key: "isMirror", label: "Mirror" },
  { icon: ArchiveIcon, key: "isArchived", label: "Archived" },
  { icon: HeartIcon, key: "isSponsorable", label: "Sponsorable" },
];

const filterOptions: readonly {
  value: AttributeFilterValue;
  label: string;
}[] = [
  { value: "any", label: "Any" },
  { value: "only", label: "Only" },
  { value: "exclude", label: "Exclude" },
];

function toAttributeFilterValue(
  value: boolean | undefined
): AttributeFilterValue {
  if (value === true) {
    return "only";
  }

  if (value === false) {
    return "exclude";
  }

  return "any";
}

function fromAttributeFilterValue(
  value: AttributeFilterValue
): boolean | undefined {
  if (value === "only") {
    return true;
  }

  if (value === "exclude") {
    return false;
  }

  return undefined;
}

export function AttributeFilters({
  value,
  onValueChange,
  defaultOpen = false,
}: AttributeFiltersProps) {
  const activeCount = Object.values(value).filter(
    (entry) => entry !== undefined
  ).length;

  function updateAttributeFilter(
    key: RepositoryAttributeKey,
    nextValue: AttributeFilterValue
  ) {
    const nextFilters = { ...value };
    nextFilters[key] = fromAttributeFilterValue(nextValue);
    onValueChange(nextFilters);
  }

  return (
    <Popover defaultOpen={defaultOpen}>
      <PopoverTrigger
        render={
          <Button
            aria-label={
              activeCount > 0 ? `Attributes (${activeCount})` : "Attributes"
            }
            className={cn(
              "gap-1.5 font-normal",
              activeCount > 0 && "border-foreground/30 bg-muted/60 font-medium"
            )}
            size="sm"
            type="button"
            variant="outline"
          />
        }
      >
        <SlidersHorizontalIcon
          aria-hidden="true"
          className="text-muted-foreground size-3.5"
        />
        <span>Attributes</span>
        {activeCount > 0 && (
          <span className="bg-primary text-primary-foreground inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs leading-none font-medium tabular-nums">
            {activeCount}
          </span>
        )}
        <ChevronDownIcon
          aria-hidden="true"
          className="text-muted-foreground size-3.5"
        />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(23rem,calc(100vw-1.5rem))] p-0"
      >
        <div className="border-border flex items-center justify-between border-b px-3.5 py-2.5">
          <span className="text-xs font-medium">Repository attributes</span>
          {activeCount > 0 && (
            <Button
              className="h-5 px-1.5 text-xs"
              onClick={() => {
                onValueChange({});
              }}
              size="xs"
              type="button"
              variant="ghost"
            >
              Reset
            </Button>
          )}
        </div>
        <div className="divide-border/60 max-h-80 divide-y overflow-y-auto overscroll-contain px-3.5">
          {attributeDefinitions.map((attribute) => {
            const current = toAttributeFilterValue(value[attribute.key]);

            return (
              <div
                className="flex items-center justify-between gap-3 py-2"
                key={attribute.key}
              >
                <span className="flex items-center gap-2 text-xs font-medium">
                  <attribute.icon
                    aria-hidden="true"
                    className="text-muted-foreground size-3.5 shrink-0"
                  />
                  {attribute.label}
                </span>
                <RadioGroup<AttributeFilterValue>
                  aria-label={attribute.label}
                  className="bg-muted inline-flex shrink-0 items-center rounded-md p-0.5"
                  onValueChange={(nextValue) => {
                    updateAttributeFilter(attribute.key, nextValue);
                  }}
                  value={current}
                >
                  {filterOptions.map((option) => {
                    const isSelected = current === option.value;
                    const isStrong = isSelected && option.value !== "any";

                    return (
                      <Radio.Root
                        className={cn(
                          "focus-visible:ring-ring/50 touch:min-h-8 cursor-default rounded-sm px-2 py-0.5 text-xs font-medium outline-none select-none focus-visible:ring-2",
                          isStrong &&
                            "bg-primary text-primary-foreground shadow-xs",
                          isSelected &&
                            !isStrong &&
                            "bg-background text-foreground shadow-xs",
                          !isSelected &&
                            "text-muted-foreground hover:text-foreground"
                        )}
                        key={option.value}
                        value={option.value}
                      >
                        {option.label}
                      </Radio.Root>
                    );
                  })}
                </RadioGroup>
              </div>
            );
          })}
        </div>
        <p className="border-border bg-muted/30 text-muted-foreground border-t px-3.5 py-2 text-xs leading-relaxed">
          Any leaves an attribute unfiltered. Source means repositories that are
          not forks. Visibility comes from the stored snapshot and may have
          changed on GitHub since. Repositories with unknown visibility match
          neither Only nor Exclude.
        </p>
      </PopoverContent>
    </Popover>
  );
}
