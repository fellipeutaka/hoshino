import { Button } from "#/components/ui/button.tsx";

export function SessionCheckError({ retry }: { retry: () => Promise<void> }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
      Could not check your session. Check your connection and try again.
      <Button
        onClick={() => {
          void retry();
        }}
        type="button"
        variant="outline"
      >
        Retry session check
      </Button>
    </div>
  );
}
