import { and, eq, exists, isNotNull, isNull } from "drizzle-orm";

import { db } from "#/db/index.ts";
import { agentChange, agentChangeTag, userTag } from "#/db/schema.ts";
import {
  isTagNameConflict,
  updateUserTagName,
} from "#/server/tags/user-tag.ts";

import { retained } from "./retention.ts";

export type UndoRenameResult =
  | { status: "undone" }
  | { status: "conflict"; reason: "changed" | "deleted" | "name_taken" };

/**
 * Give a tag its previous name back if nobody edited it since and no other tag
 * uses that name. Decides and acts in one batch, so no edit can slip between.
 */
export async function undoRename(
  userId: string,
  changeId: string
): Promise<UndoRenameResult | undefined> {
  const change = and(
    eq(agentChange.id, changeId),
    eq(agentChange.userId, userId),
    eq(agentChange.operation, "rename_tag"),
    retained(agentChange.createdAt)
  );

  // What a rename recorded never changes, so reading it first is safe.
  const [rename] = await db
    .select({
      tagId: agentChangeTag.tagId,
      previousName: agentChangeTag.previousName,
      revision: agentChangeTag.revision,
    })
    .from(agentChange)
    .innerJoin(agentChangeTag, eq(agentChangeTag.changeId, agentChange.id))
    .where(change);

  if (!rename) {
    return undefined;
  }

  const { tagId, previousName, revision } = rename;

  if (previousName === null) {
    throw new Error("A rename has no previous name");
  }

  const tag = and(eq(userTag.id, tagId), eq(userTag.userId, userId));
  const isUnedited = eq(userTag.revision, revision);

  try {
    const [[state], [current]] = await db.batch([
      db
        .select({ undoneAt: agentChange.undoneAt })
        .from(agentChange)
        .where(change),
      db.select({ revision: userTag.revision }).from(userTag).where(tag),
      db
        .update(agentChange)
        .set({ undoneAt: new Date() })
        .where(
          and(
            change,
            isNull(agentChange.undoneAt),
            exists(
              db
                .select({ id: userTag.id })
                .from(userTag)
                .where(and(tag, isUnedited))
            )
          )
        ),
      // This edit raises the revision, so undoing twice does nothing.
      updateUserTagName(
        userId,
        { id: tagId, name: previousName },
        and(
          isUnedited,
          exists(
            db
              .select({ id: agentChange.id })
              .from(agentChange)
              .where(and(change, isNotNull(agentChange.undoneAt)))
          )
        )
      ),
    ]);

    if (state?.undoneAt || current?.revision === revision) {
      return { status: "undone" };
    }

    return { status: "conflict", reason: current ? "changed" : "deleted" };
  } catch (error) {
    if (error instanceof Error && isTagNameConflict(error)) {
      return { status: "conflict", reason: "name_taken" };
    }

    throw error;
  }
}
