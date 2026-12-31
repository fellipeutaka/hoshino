import { useCallback, useRef } from "react";
import type { ReactNode, Ref } from "react";

export function useResultsFocus() {
  const resultsRef = useRef<HTMLParagraphElement>(null);

  const focusResults = useCallback(() => {
    resultsRef.current?.focus({ preventScroll: true });
    resultsRef.current?.scrollIntoView({ behavior: "instant" });
  }, []);

  return { resultsRef, focusResults };
}

export function ResultsBar({
  resultsRef,
  summary,
  children,
}: {
  resultsRef: Ref<HTMLParagraphElement>;
  summary: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p
        aria-live="polite"
        className="text-muted-foreground focus-visible:ring-ring scroll-mt-24 rounded-sm text-xs tabular-nums focus-visible:ring-2"
        ref={resultsRef}
        tabIndex={-1}
      >
        {summary}
      </p>
      {children}
    </div>
  );
}
