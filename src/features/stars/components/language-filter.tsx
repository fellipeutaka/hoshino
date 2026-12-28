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
import { useComboboxAnchor } from "#/hooks/use-combobox-anchor.ts";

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
  const anchor = useComboboxAnchor();

  return (
    <div className="flex min-w-0 flex-col gap-2 md:col-span-2">
      <label className="text-sm font-medium" htmlFor="language-filter">
        Primary languages
      </label>
      <Combobox
        items={options}
        multiple
        onValueChange={onValueChange}
        value={value}
      >
        <ComboboxChips ref={anchor}>
          <ComboboxValue>
            {(selectedLanguages: string[]) => (
              <>
                {selectedLanguages.map((language) => (
                  <ComboboxChip key={language} aria-label={language}>
                    <LanguageIcon language={language} />
                    {language}
                  </ComboboxChip>
                ))}
                <ComboboxChipsInput
                  aria-label="Filter by primary language"
                  id="language-filter"
                  placeholder={
                    selectedLanguages.length > 0 ? "" : "All languages"
                  }
                />
              </>
            )}
          </ComboboxValue>
        </ComboboxChips>
        <ComboboxContent anchor={anchor}>
          <ComboboxList>
            {(language: string) => (
              <ComboboxItem key={language} value={language}>
                <LanguageIcon language={language} />
                {language}
              </ComboboxItem>
            )}
          </ComboboxList>
          <ComboboxEmpty>No languages match that search.</ComboboxEmpty>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
