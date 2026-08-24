import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
} from "#/components/ui/combobox.tsx";
import type { UserTag } from "#/features/tags/schemas.ts";
import { useComboboxAnchor } from "#/hooks/use-combobox-anchor.ts";

export interface TagFilterValue {
  tagIds: string[];
  includeUntagged: boolean;
}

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

function toTagFilterValue(options: readonly TagFilterOption[]): TagFilterValue {
  const tagIds: string[] = [];
  let includeUntagged = false;

  for (const option of options) {
    if (option.kind === "tag") {
      tagIds.push(option.value);
    } else {
      includeUntagged = true;
    }
  }

  return {
    tagIds,
    includeUntagged,
  };
}

export function TagFilter({ options, value, onValueChange }: TagFilterProps) {
  const anchor = useComboboxAnchor();
  const filterOptions: TagFilterOption[] = [
    ...options.map((tag) => ({
      kind: "tag" as const,
      label: tag.name,
      value: tag.id,
    })),
    untaggedOption,
  ];
  const selectedTagIds = new Set(value.tagIds);
  const selectedOptions = filterOptions.filter(
    (option) =>
      (option.kind === "tag" && selectedTagIds.has(option.value)) ||
      (option.kind === "untagged" && value.includeUntagged)
  );

  return (
    <div className="flex min-w-0 flex-col gap-2 md:col-span-2">
      <label className="text-sm font-medium" htmlFor="tag-filter">
        Tags
      </label>
      <Combobox
        isItemEqualToValue={(
          item: TagFilterOption,
          selected: TagFilterOption
        ) => item.value === selected.value}
        items={filterOptions}
        multiple
        onValueChange={(nextValue) => {
          onValueChange(toTagFilterValue(nextValue));
        }}
        value={selectedOptions}
      >
        <ComboboxChips ref={anchor}>
          <ComboboxValue>
            {(selected: TagFilterOption[]) => (
              <>
                {selected.map((option) => (
                  <ComboboxChip key={option.value} aria-label={option.label}>
                    {option.label}
                  </ComboboxChip>
                ))}
                <ComboboxChipsInput
                  aria-label="Filter by tag"
                  id="tag-filter"
                  placeholder={selected.length > 0 ? "" : "All tags"}
                />
              </>
            )}
          </ComboboxValue>
        </ComboboxChips>
        <ComboboxContent anchor={anchor}>
          <ComboboxList>
            {(option: TagFilterOption) => (
              <ComboboxItem key={option.value} value={option}>
                {option.label}
              </ComboboxItem>
            )}
          </ComboboxList>
          <ComboboxEmpty>No tags match that search.</ComboboxEmpty>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
