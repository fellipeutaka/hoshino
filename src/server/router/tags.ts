import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { authorized } from "#/server/middleware/auth.ts";
import {
  databaseUserTagStore,
  UserTagNameConflictError,
} from "#/server/tags/user-tag.ts";
import type { UserTagRecord, UserTagStore } from "#/server/tags/user-tag.ts";

export type { UserTagStore } from "#/server/tags/user-tag.ts";

const tagNameSchema = z
  .string()
  .trim()
  .min(1, "Tag names cannot be empty.")
  .max(50, "Tag names must be 50 characters or fewer.");

const tagIdSchema = z.string().trim().min(1);

function toPublicTag(tag: UserTagRecord) {
  return { id: tag.id, name: tag.name };
}

function tagNotFound(tagId: string): never {
  throw new ORPCError("NOT_FOUND", {
    message: `Tag ${tagId} was not found.`,
  });
}

export function createListProcedure(
  store: UserTagStore = databaseUserTagStore
) {
  return authorized.handler(async ({ context }) => {
    const tags = await store.list(context.user.id);
    return tags.map(toPublicTag);
  });
}

export function createCreateProcedure(
  store: UserTagStore = databaseUserTagStore
) {
  return authorized
    .input(z.object({ name: tagNameSchema }))
    .handler(async ({ context, input }) => {
      try {
        const tag = await store.create(context.user.id, input.name);
        return toPublicTag(tag);
      } catch (error) {
        if (error instanceof UserTagNameConflictError) {
          throw new ORPCError("CONFLICT", { message: error.message });
        }

        throw error;
      }
    });
}

export function createRenameProcedure(
  store: UserTagStore = databaseUserTagStore
) {
  return authorized
    .input(z.object({ tagId: tagIdSchema, name: tagNameSchema }))
    .handler(async ({ context, input }) => {
      try {
        const tag = await store.rename(
          context.user.id,
          input.tagId,
          input.name
        );

        if (!tag) {
          tagNotFound(input.tagId);
        }

        return toPublicTag(tag);
      } catch (error) {
        if (error instanceof UserTagNameConflictError) {
          throw new ORPCError("CONFLICT", { message: error.message });
        }

        throw error;
      }
    });
}

export function createDeleteProcedure(
  store: UserTagStore = databaseUserTagStore
) {
  return authorized
    .input(z.object({ tagId: tagIdSchema }))
    .handler(async ({ context, input }) => {
      const deleted = await store.delete(context.user.id, input.tagId);

      if (!deleted) {
        tagNotFound(input.tagId);
      }

      return { id: input.tagId };
    });
}

export const list = createListProcedure();
export const create = createCreateProcedure();
export const rename = createRenameProcedure();
export const remove = createDeleteProcedure();

export default {
  list,
  create,
  rename,
  delete: remove,
};
