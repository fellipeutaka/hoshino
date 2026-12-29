import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "#/components/ui/button.tsx";

interface CopyableProps {
  /** What the text is, as in "Copy MCP URL". */
  label: string;
  text: string;
}

export function Copyable({ label, text }: CopyableProps) {
  const [state, setState] = useState<"ready" | "copied" | "failed">("ready");

  const copied = state === "copied";

  useEffect(() => {
    const timer = setTimeout(() => {
      if (copied) {
        setState("ready");
      }
    }, 2000);

    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="space-y-2">
      <div className="bg-muted flex items-center gap-2 rounded-lg border py-1 pr-1 pl-3">
        <code className="min-w-0 flex-1 py-1.5 text-sm wrap-anywhere">
          {text}
        </code>
        <Button
          aria-label={`Copy ${label}`}
          onClick={() => {
            void copy();
          }}
          size="icon"
          type="button"
          variant="ghost"
        >
          {copied ? (
            <CheckIcon aria-hidden="true" />
          ) : (
            <CopyIcon aria-hidden="true" />
          )}
        </Button>
      </div>
      <output className="sr-only">{copied && `${label} copied`}</output>
      {state === "failed" && (
        <p className="text-destructive text-sm" role="alert">
          Could not copy. Select the text and copy it instead.
        </p>
      )}
    </div>
  );
}
