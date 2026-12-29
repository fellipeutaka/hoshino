import { useRef, useState } from "react";
import type { ComponentType } from "react";

import { Button } from "#/components/ui/button.tsx";

export function SignedOutHome({
  Demo,
}: {
  Demo: ComponentType<{ onLeave: () => void }>;
}) {
  const [demoOpen, setDemoOpen] = useState(false);
  const restoreFocus = useRef(false);

  if (demoOpen) {
    return (
      <Demo
        onLeave={() => {
          restoreFocus.current = true;
          setDemoOpen(false);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="grid gap-6 md:grid-cols-2 md:gap-12">
        <section className="space-y-3">
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
            Find the project you starred
          </h2>
          <p>
            Hoshino imports and updates your stars only when you choose{" "}
            <strong>Sync starred repos</strong> after signing in.
          </p>
          <p>
            Search by name or description, or combine filters. For example, find
            repositories owned by denoland with Rust or TypeScript as their
            primary language and exclude archived projects.
          </p>
          <p>
            Add a private tag like “Try next” to projects you want to revisit.
          </p>
          <Button
            className="min-h-11"
            onClick={() => {
              setDemoOpen(true);
            }}
            ref={(button) => {
              if (button && restoreFocus.current) {
                restoreFocus.current = false;
                button.focus();
              }
            }}
            type="button"
            variant="outline"
          >
            Try the demo
          </Button>
        </section>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
            What GitHub asks you to allow
          </h2>
          <p>
            Hoshino requests access to your profile and email addresses,
            including private ones. GitHub’s <code>repo</code> permission grants
            read and write access to public and private repositories.
          </p>
          <p>
            Hoshino needs this permission to include private stars. It never
            changes your stars or writes to repositories.
          </p>
        </section>
      </div>
      <figure className="space-y-3">
        <figcaption className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
          Example library
          <a
            className="text-primary focus-visible:ring-ring rounded-sm py-3 underline underline-offset-4 focus-visible:ring-2"
            href="/library.webp"
          >
            View full-size screenshot
          </a>
        </figcaption>
        <img
          alt="The filtered library shows denoland/deno (Rust) and denoland/std (TypeScript), both tagged Try next."
          className="border-border h-auto w-full rounded-xl border"
          height={2664}
          src="/library.webp"
          width={2148}
        />
      </figure>
    </div>
  );
}
