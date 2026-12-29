const format = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  dateStyle: "medium",
  timeStyle: "short",
});

// Two connections can have the same client name and start in the same minute.
const preciseFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
});

export function UtcTime({
  value,
  precise = false,
}: {
  value: Date;
  precise?: boolean;
}) {
  const formatter = precise ? preciseFormat : format;

  return (
    <time dateTime={value.toISOString()}>{formatter.format(value)} UTC</time>
  );
}
