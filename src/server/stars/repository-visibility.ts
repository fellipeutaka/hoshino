import { z } from "zod";

import { star } from "#/db/schema.ts";
import type { RepositoryVisibility } from "#/db/schema.ts";

// A missing or unsupported value is absent evidence, not a malformed response.
export const reportedVisibilitySchema = z
  .enum(star.visibility.enumValues)
  .nullish()
  .catch(null);

// GitHub sets the private flag on both private and internal repositories.
const expectedPrivateFlag = {
  public: false,
  private: true,
  internal: true,
} satisfies Record<RepositoryVisibility, boolean>;

// The only place that turns GitHub's facts into a classification. Consumers
// read the stored star.visibility. The private flag can contradict GitHub's
// explicit visibility but never stands in for it. Null means unknown.
export function classifyRepositoryVisibility(reported: {
  visibility?: RepositoryVisibility | null;
  private: boolean;
}): RepositoryVisibility | null {
  const { visibility } = reported;

  return visibility && expectedPrivateFlag[visibility] === reported.private
    ? visibility
    : null;
}
