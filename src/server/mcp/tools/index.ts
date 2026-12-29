import { assignTags } from "./assign-tags.ts";
import { createTag } from "./create-tag.ts";
import { deleteTag } from "./delete-tag.ts";
import { getConfirmationStatus } from "./get-confirmation-status.ts";
import { getConnection } from "./get-connection.ts";
import { getLibrarySummary } from "./get-library-summary.ts";
import { getStar } from "./get-star.ts";
import { listFilters } from "./list-filters.ts";
import { listTags } from "./list-tags.ts";
import { renameTag } from "./rename-tag.ts";
import { searchStarsTool } from "./search-stars.ts";
import { unassignTags } from "./unassign-tags.ts";

/** Every tool an agent can list and call. */
export const tools = [
  getConnection,
  getLibrarySummary,
  getStar,
  listFilters,
  listTags,
  searchStarsTool,
  createTag,
  assignTags,
  unassignTags,
  renameTag,
  deleteTag,
  getConfirmationStatus,
];
