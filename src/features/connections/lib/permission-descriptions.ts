import type { Permission } from "./connection-request.ts";

export const permissionDescriptions: Record<
  Permission,
  { label: string; details: string }
> = {
  "stars:read": {
    label: "Public repositories",
    details:
      "See the public repositories you starred, with their descriptions and other details. Every connection includes this.",
  },
  "stars:read:private": {
    label: "Private repositories",
    details:
      "See the private repositories you starred, with the same details. Internal repositories are never shared.",
  },
  "tags:read": {
    label: "Read tags",
    details:
      "See every tag in your library, including unused tags and tags used only on repositories the agent cannot see. A tag name can reveal personal information.",
  },
  "tags:write": {
    label: "Manage tags",
    details:
      "Create tags and change which repositories have them. This turns on Read tags, because the agent has to know the tags it manages. Renaming or deleting a tag still needs your confirmation in Hoshino.",
  },
};
