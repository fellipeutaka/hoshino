import { Avatar } from "@hamur/ui-react/avatar";
import { Virtualizer } from "@hamur/ui-react/virtualizer";

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "#/components/ui/combobox.tsx";
import { InputGroupAddon } from "#/components/ui/input-group.tsx";
import { useComboboxAnchor } from "#/hooks/use-combobox-anchor.ts";

function OwnerAvatar({ login }: { login: string }) {
  return (
    <Avatar.Root
      aria-hidden="true"
      className="bg-muted text-muted-foreground relative inline-flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-medium"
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
  const anchor = useComboboxAnchor();

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label className="text-sm font-medium" htmlFor="owner-filter">
        Owner or organization
      </label>
      <Combobox
        items={options}
        onValueChange={(login) => {
          onValueChange(login ?? "");
        }}
        value={value || null}
      >
        <ComboboxInput
          groupRef={anchor}
          aria-label="Filter by owner or organization"
          id="owner-filter"
          placeholder="All owners"
          showClear
        >
          {showAvatars && value && (
            <InputGroupAddon>
              <OwnerAvatar login={value} />
            </InputGroupAddon>
          )}
        </ComboboxInput>
        <ComboboxContent anchor={anchor}>
          <ComboboxEmpty>No owners match that search.</ComboboxEmpty>
          <ComboboxList>
            <Virtualizer<string> estimatedItemHeight={28} scrollElement={null}>
              {(owner, index) => (
                <ComboboxItem index={index} key={owner} value={owner}>
                  {showAvatars && <OwnerAvatar login={owner} />}
                  <span className="truncate">{owner}</span>
                </ComboboxItem>
              )}
            </Virtualizer>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
