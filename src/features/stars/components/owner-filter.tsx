import { Avatar } from "@hamur/ui-react/avatar";
import { CheckIcon, ChevronDownIcon, SearchIcon, UserIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import { cn } from "#/lib/cva";

function OwnerAvatar({ login }: { login: string }) {
  return (
    <Avatar.Root
      aria-hidden="true"
      className="bg-muted text-muted-foreground relative inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-full text-[10px] font-medium"
    >
      <Avatar.Image
        alt=""
        className="absolute inset-0 size-full object-cover data-error:invisible data-loading:invisible"
        keepMounted
        loading="lazy"
        referrerPolicy="no-referrer"
        src={`https://github.com/${encodeURIComponent(login)}.png?size=40`}
      />
      <Avatar.Fallback>{login.charAt(0).toUpperCase()}</Avatar.Fallback>
    </Avatar.Root>
  );
}

interface OwnerFilterProps {
  options: string[];
  showAvatars?: boolean;
  value: string;
  onValueChange: (value: string) => void;
}

export function OwnerFilter({
  options,
  showAvatars = true,
  value,
  onValueChange,
}: OwnerFilterProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const normalizedQuery = query.trim().toLowerCase();

  const filteredOptions = normalizedQuery
    ? options.filter((owner) => owner.toLowerCase().includes(normalizedQuery))
    : options;

  const isActive = Boolean(value);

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
            aria-label={isActive ? `Owner: ${value}` : "Owner"}
            className={cn(
              "gap-1.5 font-normal",
              isActive && "border-foreground/30 bg-muted/60 font-medium"
            )}
            size="sm"
            type="button"
            variant="outline"
          />
        }
      >
        <UserIcon
          aria-hidden="true"
          className="text-muted-foreground size-3.5"
        />
        <span>Owner</span>
        {isActive && (
          <span className="bg-primary text-primary-foreground inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs leading-none font-medium tabular-nums">
            1
          </span>
        )}
        <ChevronDownIcon
          aria-hidden="true"
          className="text-muted-foreground size-3.5"
        />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0">
        <div className="border-border flex items-center justify-between border-b px-3 py-2">
          <span className="text-xs font-medium">Owner or organization</span>
          {isActive && (
            <Button
              className="h-5 px-1.5 text-xs"
              onClick={() => {
                onValueChange("");
                setOpen(false);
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
              aria-label="Filter by owner or organization"
              className="h-8 pl-8 text-xs"
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder="Search owners…"
              value={query}
            />
          </div>
          {filteredOptions.length === 0 ? (
            <p className="text-muted-foreground py-4 text-center text-xs">
              No owners match that search.
            </p>
          ) : (
            <ul
              aria-label="Owners"
              className="mt-1.5 max-h-56 overflow-y-auto overscroll-contain"
            >
              {filteredOptions.map((owner) => {
                const selected = owner === value;

                return (
                  <li key={owner}>
                    <button
                      aria-pressed={selected}
                      className={cn(
                        "hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground touch:min-h-11 flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none select-none",
                        selected && "font-medium"
                      )}
                      onClick={() => {
                        onValueChange(selected ? "" : owner);
                        setOpen(false);
                      }}
                      type="button"
                    >
                      {showAvatars && <OwnerAvatar login={owner} />}
                      <span className="min-w-0 flex-1 truncate">{owner}</span>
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
