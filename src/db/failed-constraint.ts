/**
 * Whether D1 refused a query because of this constraint. Drizzle wraps the
 * error of a single query but not that of a batch.
 */
export function failedConstraint(error: Error, constraint: string): boolean {
  return (
    error.message.includes(constraint) ||
    (error.cause instanceof Error && failedConstraint(error.cause, constraint))
  );
}
