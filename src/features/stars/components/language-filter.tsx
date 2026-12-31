import {
  CheckIcon,
  ChevronDownIcon,
  Code2Icon,
  SearchIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import { cn } from "#/lib/cva";

import { LanguageIcon } from "./language-icon.tsx";

interface LanguageFilterProps {
  options: string[];
  value: string[];
  onValueChange: (value: string[]) => void;
}

export function LanguageFilter({
  options,
  value,
  onValueChange,
}: LanguageFilterProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const selectedSet = new Set(value);
  const normalizedQuery = query.trim().toLowerCase();

  const filteredOptions = normalizedQuery
    ? options.filter((language) =>
        language.toLowerCase().includes(normalizedQuery)
      )
    : options;

  function toggleLanguage(language: string) {
    if (selectedSet.has(language)) {
      onValueChange(value.filter((item) => item !== language));
    } else {
      onValueChange([...value, language]);
    }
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
            aria-label={
              value.length > 0 ? `Language (${value.length})` : "Language"
            }
            className={cn(
              "gap-1.5 font-normal",
              value.length > 0 && "border-foreground/30 bg-muted/60 font-medium"
            )}
            size="sm"
            type="button"
            variant="outline"
          />
        }
      >
        <Code2Icon
          aria-hidden="true"
          className="text-muted-foreground size-3.5"
        />
        <span>Language</span>
        {value.length > 0 && (
          <span className="bg-primary text-primary-foreground inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs leading-none font-medium tabular-nums">
            {value.length}
          </span>
        )}
        <ChevronDownIcon
          aria-hidden="true"
          className="text-muted-foreground size-3.5"
        />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0">
        <div className="border-border flex items-center justify-between border-b px-3 py-2">
          <span className="text-xs font-medium">Primary languages</span>
          {value.length > 0 && (
            <Button
              className="h-5 px-1.5 text-xs"
              onClick={() => {
                onValueChange([]);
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
              aria-label="Filter by primary language"
              className="h-8 pl-8 text-xs"
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder="Search languages…"
              value={query}
            />
          </div>
          {filteredOptions.length === 0 ? (
            <p className="text-muted-foreground py-4 text-center text-xs">
              No languages match that search.
            </p>
          ) : (
            <ul
              aria-label="Primary languages"
              className="mt-1.5 max-h-56 overflow-y-auto overscroll-contain"
            >
              {filteredOptions.map((language) => {
                const selected = selectedSet.has(language);

                return (
                  <li key={language}>
                    <button
                      aria-pressed={selected}
                      className={cn(
                        "hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground touch:min-h-11 flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none select-none",
                        selected && "font-medium"
                      )}
                      onClick={() => {
                        toggleLanguage(language);
                      }}
                      type="button"
                    >
                      <LanguageIcon language={language} />
                      <span className="min-w-0 flex-1 truncate">
                        {language}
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
