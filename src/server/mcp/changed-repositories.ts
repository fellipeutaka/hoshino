import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentChangeAssignment as assignment,
  agentChangeTag,
  star,
} from "#/db/schema.ts";

import { retained } from "./retention.ts";

const pageSize = 50;

/** Read one change on demand. Even a deleted tag has its name in history. */
export async function listChangedRepositories(
  userId: string,
  changeId: string,
  cursor?: string
) {
  const rows = await db
    .select({
      id: assignment.starId,
      fullName: star.fullName,
      tags: sql<string>`json_group_array(${agentChangeTag.name} order by ${agentChangeTag.name})`,
    })
    .from(assignment)
    .innerJoin(agentChange, eq(agentChange.id, assignment.changeId))
    .innerJoin(star, eq(star.id, assignment.starId))
    .innerJoin(
      agentChangeTag,
      and(
        eq(agentChangeTag.changeId, assignment.changeId),
        eq(agentChangeTag.tagId, assignment.tagId)
      )
    )
    .where(
      and(
        eq(assignment.changeId, changeId),
        eq(agentChange.userId, userId),
        eq(star.userId, userId),
        retained(agentChange.createdAt),
        cursor === undefined ? undefined : gt(assignment.starId, cursor)
      )
    )
    .groupBy(assignment.starId)
    .orderBy(assignment.starId)
    .limit(pageSize + 1);

  return {
    repositories: rows.slice(0, pageSize).map(({ tags, ...repository }) => ({
      ...repository,
      tags: z.array(z.string()).parse(JSON.parse(tags)),
    })),
    nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
  };
}
