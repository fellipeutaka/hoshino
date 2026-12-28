import { DownloadIcon } from "lucide-react";

import { buttonVariants } from "#/components/ui/button.tsx";

export function LibraryExport() {
  return (
    <footer className="border-border flex flex-col items-start gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
      <p
        className="text-muted-foreground max-w-prose text-sm"
        id="export-privacy"
      >
        The full library includes private repository details and your tags, even
        when filters hide them. Keep the file private.
      </p>
      <a
        aria-describedby="export-privacy"
        className={buttonVariants({ variant: "outline" })}
        download
        href="/api/library/export"
      >
        <DownloadIcon aria-hidden="true" data-icon="inline-start" />
        Export library (JSON)
      </a>
    </footer>
  );
}
