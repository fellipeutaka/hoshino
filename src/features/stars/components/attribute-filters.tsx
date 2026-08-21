import { RadioGroup, RadioGroupItem } from "#/components/ui/radio-group.tsx";
import type {
  RepositoryAttributeFilters,
  RepositoryAttributeKey,
} from "#/features/stars/schemas.ts";

type AttributeFilterValue = "any" | "only" | "exclude";

interface AttributeDefinition {
  key: RepositoryAttributeKey;
  label: string;
}

interface AttributeFiltersProps {
  value: RepositoryAttributeFilters;
  onValueChange: (value: RepositoryAttributeFilters) => void;
}

const attributeDefinitions: readonly AttributeDefinition[] = [
  { key: "isPrivate", label: "Private" },
  { key: "isFork", label: "Fork" },
  { key: "isSource", label: "Source" },
  { key: "isTemplate", label: "Template" },
  { key: "isMirror", label: "Mirror" },
  { key: "isArchived", label: "Archived" },
  { key: "isSponsorable", label: "Sponsorable" },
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

function fromAttributeFilterValue(value: string): boolean | undefined {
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
}: AttributeFiltersProps) {
  function updateAttributeFilter(
    key: RepositoryAttributeKey,
    nextValue: string
  ) {
    const nextFilters = { ...value };
    const booleanValue = fromAttributeFilterValue(nextValue);

    nextFilters[key] = booleanValue;

    onValueChange(nextFilters);
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-3 md:col-span-2">
      <legend className="text-sm font-medium">Repository attributes</legend>
      <p className="text-muted-foreground text-xs">
        Any leaves an attribute unfiltered. Source means repositories that are
        not forks.
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {attributeDefinitions.map((attribute) => (
          <div
            className="border-border/70 flex min-w-0 flex-col gap-2 rounded-lg border p-3"
            key={attribute.key}
          >
            <span className="text-sm font-medium">{attribute.label}</span>
            <RadioGroup
              aria-label={attribute.label}
              className="flex flex-wrap gap-x-3 gap-y-2"
              onValueChange={(nextValue) => {
                updateAttributeFilter(attribute.key, nextValue);
              }}
              value={toAttributeFilterValue(value[attribute.key])}
            >
              {filterOptions.map((option) => (
                <label
                  className="text-muted-foreground inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium"
                  key={option.value}
                >
                  <RadioGroupItem value={option.value} />
                  {option.label}
                </label>
              ))}
            </RadioGroup>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
