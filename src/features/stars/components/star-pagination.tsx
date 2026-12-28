import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
} from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";

interface StarPaginationProps {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
}

export function StarPagination({
  page,
  pageCount,
  onPageChange,
}: StarPaginationProps) {
  return (
    <nav
      aria-label="Repository pages"
      className="grid grid-cols-[repeat(4,auto)] items-center justify-center gap-2 sm:flex sm:flex-wrap"
    >
      <Button
        aria-label="First page"
        disabled={page === 1}
        onClick={() => {
          onPageChange(1);
        }}
        size="icon"
        type="button"
        variant="outline"
      >
        <ChevronsLeftIcon aria-hidden="true" />
      </Button>
      <Button
        aria-label="Previous page"
        disabled={page === 1}
        onClick={() => {
          onPageChange(page - 1);
        }}
        size="icon"
        type="button"
        variant="outline"
      >
        <ChevronLeftIcon aria-hidden="true" />
      </Button>
      <form
        className="col-span-4 row-start-2 flex items-center justify-center gap-1.5 px-1 text-sm tabular-nums"
        onSubmit={(event) => {
          event.preventDefault();
          const next = Number(new FormData(event.currentTarget).get("page"));

          if (Number.isInteger(next) && next > 0 && next <= pageCount) {
            onPageChange(next);
          }
        }}
      >
        Page
        <Input
          aria-label="Go to page"
          className="w-16 [appearance:textfield] appearance-none px-1 text-center [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          defaultValue={page}
          enterKeyHint="go"
          inputMode="numeric"
          key={page}
          name="page"
          onBlur={(event) => {
            event.currentTarget.value = String(page);
          }}
          onFocus={(event) => {
            event.currentTarget.select();
          }}
          max={pageCount}
          min={1}
          type="number"
          required
          title="Enter a page number and press Enter"
        />
        of {pageCount}
      </form>
      <Button
        aria-label="Next page"
        disabled={page >= pageCount}
        onClick={() => {
          onPageChange(page + 1);
        }}
        size="icon"
        type="button"
        variant="outline"
      >
        <ChevronRightIcon aria-hidden="true" />
      </Button>
      <Button
        aria-label="Last page"
        disabled={page >= pageCount}
        onClick={() => {
          onPageChange(pageCount);
        }}
        size="icon"
        type="button"
        variant="outline"
      >
        <ChevronsRightIcon aria-hidden="true" />
      </Button>
    </nav>
  );
}
