import { CheckIcon, ChevronDownIcon, SearchIcon, TagIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import type { TagFilterValue } from "#/features/stars/lib/tag-filter.ts";
import type { UserTag } from "#/features/tags/schemas.ts";
import { cn } from "#/lib/cva";

interface TagFilterOption {
  kind: "tag" | "untagged";
  label: string;
  value: string;
}

interface TagFilterProps {
  options: readonly UserTag[];
  value: TagFilterValue;
  onValueChange: (value: TagFilterValue) => void;
}

const untaggedOption: TagFilterOption = {
  kind: "untagged",
  label: "Untagged",
  value: "__untagged__",
};

export function TagFilter({ options, value, onValueChange }: TagFilterProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filterOptions: TagFilterOption[] = [
    ...options.map((tag) => ({
      kind: "tag" as const,
      label: tag.name,
      value: tag.id,
    })),
    untaggedOption,
  ];

  const selectedTagIds = new Set(value.tagIds);
  const activeCount = value.tagIds.length + (value.includeUntagged ? 1 : 0);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredOptions = normalizedQuery
    ? filterOptions.filter((option) =>
        option.label.toLowerCase().includes(normalizedQuery)
      )
    : filterOptions;

  function toggleOption(option: TagFilterOption) {
    if (option.kind === "untagged") {
      onValueChange({
        ...value,
        includeUntagged: !value.includeUntagged,
      });

      return;
    }

    const nextTagIds = selectedTagIds.has(option.value)
      ? value.tagIds.filter((id) => id !== option.value)
      : [...value.tagIds, option.value];

    onValueChange({
      ...value,
      tagIds: nextTagIds,
    });
  }

  return (
    <Popover
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);

        if (!nextOpen) {
          setQuery("");
        }
      }}
      open={open}
    >
      <PopoverTrigger
        render={
          <Button
            aria-label={activeCount > 0 ? `Tags (${activeCount})` : "Tags"}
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
        <TagIcon
          aria-hidden="true"
          className="text-muted-foreground size-3.5"
        />
        <span>Tags</span>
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
      <PopoverContent className="w-64 p-0">
        <div className="border-border flex items-center justify-between border-b px-3 py-2">
          <span className="text-xs font-medium">Tags</span>
          {activeCount > 0 && (
            <Button
              className="h-5 px-1.5 text-xs"
              onClick={() => {
                onValueChange({ tagIds: [], includeUntagged: false });
              }}
              size="xs"
              type="button"
              variant="ghost"
            >
              Clear
            </Button>
          )}
        </div>
        <div className="p-2">
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            />
            <Input
              aria-label="Filter by tag"
              className="h-8 pl-8 text-xs"
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder="Search tags…"
              value={query}
            />
          </div>
          {filteredOptions.length === 0 ? (
            <p className="text-muted-foreground py-4 text-center text-xs">
              No tags match that search.
            </p>
          ) : (
            <ul
              aria-label="Tags"
              className="mt-1.5 max-h-56 overflow-y-auto overscroll-contain"
            >
              {filteredOptions.map((option) => {
                const selected =
                  option.kind === "tag"
                    ? selectedTagIds.has(option.value)
                    : value.includeUntagged;

                return (
                  <li key={option.value}>
                    <button
                      aria-pressed={selected}
                      className={cn(
                        "hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground touch:min-h-11 flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none select-none",
                        selected && "font-medium",
                        option.kind === "untagged" &&
                          options.length > 0 &&
                          !normalizedQuery &&
                          "border-border/70 mt-1 border-t pt-2"
                      )}
                      onClick={() => {
                        toggleOption(option);
                      }}
                      type="button"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {option.label}
                      </span>
                      {selected && (
                        <CheckIcon
                          aria-hidden="true"
                          className="size-3.5 shrink-0"
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
