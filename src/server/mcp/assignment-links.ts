import { and, eq, sql } from "drizzle-orm";

import { starTag } from "#/db/schema.ts";

import type { AssignmentPlan } from "./assignment-plan.ts";

type Targets = AssignmentPlan["targets"];

/** One row per repository and tag. Takes one parameter, whatever the length. */
export function requestedLinks(targets: Targets) {
  const starId = sql<string>`target.value ->> 'starId'`;
  const tagId = sql<string>`wanted.value`;

  return {
    rows: sql`json_each(${JSON.stringify(targets)}) as target, json_each(target.value, '$.tagIds') as wanted`,
    starId,
    tagId,
    targetIndex: sql<number>`target.key`,
    tagIndex: sql<number>`wanted.key`,
    isLink: and(eq(starTag.starId, starId), eq(starTag.tagId, tagId)),
  };
}
