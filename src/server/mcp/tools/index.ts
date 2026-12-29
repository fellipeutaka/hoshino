import { createTag } from "./create-tag.ts";
import { getConfirmationStatus } from "./get-confirmation-status.ts";
import { getConnection } from "./get-connection.ts";
import { getStar } from "./get-star.ts";
import { listFilters } from "./list-filters.ts";
import { renameTag } from "./rename-tag.ts";
import { searchStarsTool } from "./search-stars.ts";

/** Every tool an agent can list and call. */
export const tools = [
  getConnection,
  getStar,
  listFilters,
  searchStarsTool,
  createTag,
  renameTag,
  getConfirmationStatus,
];
