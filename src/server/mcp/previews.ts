import { and, eq, exists, isNull, notExists, sql } from "drizzle-orm";
import { z } from "zod";

import { failedConstraint } from "#/db/failed-constraint.ts";
import { db } from "#/db/index.ts";
import { agentPreview, star, starTag, userTag } from "#/db/schema.ts";
import { matchesExactly } from "#/server/stars/search.ts";
import { filterSelectionSchema } from "#/server/stars/selection.ts";

import {
  agentAccess,
  liveConnection,
  starsReadableNow,
  targetsReadableNow,
} from "./access.ts";
import type { AgentConnection } from "./access.ts";
import type { ResolvedAssignmentPlan } from "./assignment-plan.ts";
import { frozenSelectionSchema } from "./continuations.ts";
import { applicable, previewExpired, previewLifetime } from "./retention.ts";
import { tagSchema } from "./tags.ts";
import { permissionRequired, ToolError } from "./tools/tool-error.ts";

type Tool = typeof agentPreview.$inferSelect.operation;

const positions = z.array(z.int());

/**
 * A plan and the state it was made for. Targets name tags by their position in
 * `tags`, because 500 repositories with 20 tags would repeat 10,000 IDs.
 */
const storedPlanSchema = z.object({
  /** ID and revision. New tags have none. */
  tags: z.array(z.tuple([z.string(), z.int().nullable()])),
  newTags: z.array(tagSchema),
  /** Repository, its requested tags that are missing and those it has. */
  targets: z.array(z.tuple([z.string(), positions, positions])),
  selection: filterSelectionSchema.optional(),
  batch: z
    .object({
      continuationId: z.string(),
      createdAt: z.coerce.date(),
      total: z.int(),
      from: z.int(),
      to: z.int(),
      selection: frozenSelectionSchema.optional(),
    })
    .optional(),
  names: z.array(z.tuple([z.string(), z.string()])),
});

type StoredPlan = z.infer<typeof storedPlanSchema>;

/** Record which of the planned links exist right now. */
async function describePlan({
  targets,
  newTags,
  selection,
  batch,
  names,
  revisions,
}: ResolvedAssignmentPlan): Promise<StoredPlan> {
  // A tag used only to select repositories can also be renamed or replaced.
  const tagIds = [
    ...new Set([
      ...targets.flatMap((target) => target.tagIds),
      ...(selection?.tagIds ?? []),
    ]),
  ];

  // Positions, because this can find 10,000 links. The cross join keeps SQLite
  // from reading every tag of a repository for each requested one.
  const links = await db
    .select({
      target: sql<number>`target.key`.as("target"),
      tag: sql<number>`wanted.key`.as("tag"),
    })
    .from(
      sql`json_each(${JSON.stringify(targets)}) as target, json_each(target.value, '$.tagIds') as wanted`
    )
    .crossJoin(starTag)
    .where(
      and(
        eq(starTag.starId, sql`target.value ->> 'starId'`),
        eq(starTag.tagId, sql`wanted.value`)
      )
    );

  const positionOf = new Map(tagIds.map((id, position) => [id, position]));
  const linked = targets.map(() => new Set<number>());

  for (const { target, tag } of links) {
    linked[target].add(tag);
  }

  return {
    tags: tagIds.map((id) => [id, revisions.get(id) ?? null]),
    newTags,
    targets: targets.map((target, index) => {
      const present: number[] = [];
      const missing: number[] = [];

      for (const [tag, id] of target.tagIds.entries()) {
        const position = positionOf.get(id);

        if (position === undefined) {
          throw new Error("A tag is missing from the preview.");
        }

        const list = linked[index].has(tag) ? present : missing;
        list.push(position);
      }

      return [target.starId, missing, present];
    }),
    selection,
    batch,
    names,
  };
}

/** Match a preview this connection can apply with this tool right now. */
function previewOf(
  tool: Tool,
  previewId: string,
  { connectionId }: AgentConnection
) {
  return and(
    eq(agentPreview.id, previewId),
    eq(agentPreview.connectionId, connectionId),
    eq(agentPreview.operation, tool),
    applicable(agentPreview.createdAt)
  );
}

// One answer for all of these, so an ID tells nothing about anyone's preview.
function previewNotFound() {
  return new ToolError(
    "preview_not_found",
    "This connection has no such preview for this tool. A preview works once and for five minutes. Nothing changed. Make a new one with dryRun."
  );
}

/** Even a private filter with no targets requires both token and grant access. */
function filterPermission(
  selection: StoredPlan["selection"],
  connection: AgentConnection
) {
  const privateAccess = connection.permissions.includes("stars:read:private")
    ? exists(liveConnection(connection, "stars:read:private"))
    : sql`false`;

  return selection?.isPrivate ? privateAccess : undefined;
}

/** Keep a plan for five minutes and tell the agent what it would change. */
export async function storePreview(
  tool: Tool,
  plan: ResolvedAssignmentPlan,
  connection: AgentConnection
) {
  const stored = await describePlan(plan);

  const allowed = and(
    targetsReadableNow(connection, plan.targets, plan.batch?.selection),
    filterPermission(plan.selection, connection)
  );

  const id = crypto.randomUUID();
  const createdAt = new Date();

  try {
    await db.batch([
      db.delete(agentPreview).where(previewExpired(agentPreview.createdAt)),
      // Without a live connection, null aborts the batch.
      db.insert(agentPreview).values({
        id,
        connectionId: sql`${liveConnection(connection, "tags:write")}`,
        operation: tool,
        plan: sql`case when ${allowed} then ${JSON.stringify(stored)} end`,
        createdAt,
      }),
    ]);
  } catch (error) {
    if (error instanceof Error) {
      if (
        failedConstraint(
          error,
          "NOT NULL constraint failed: agent_preview.connection_id"
        )
      ) {
        throw permissionRequired("tags:write");
      }

      if (
        failedConstraint(
          error,
          "NOT NULL constraint failed: agent_preview.plan"
        )
      ) {
        throw previewOutdated();
      }
    }

    throw error;
  }

  const matched = stored.targets.length;

  const changed = stored.targets.filter(
    ([, missing, present]) =>
      (tool === "assign_tags" ? missing : present).length
  ).length;

  return {
    matched,
    changed,
    unchanged: matched - changed,
    // Their IDs work only once the preview is applied.
    createdTags: [],
    operationId: null,
    preview: {
      id,
      expiresAt: new Date(createdAt.getTime() + previewLifetime).toISOString(),
      newTags: plan.newTags.map(({ name }) => name),
    },
  };
}

/** One row per repository and tag of a list in a target. */
function linksIn(
  targets: { starId: string; missing: string[]; present: string[] }[],
  list: "missing" | "present"
) {
  return {
    rows: sql`json_each(${JSON.stringify(
      targets.map((target) => ({ starId: target.starId, tagIds: target[list] }))
    )}) as target, json_each(target.value, '$.tagIds') as wanted`,
    isLink: and(
      eq(starTag.starId, sql`target.value ->> 'starId'`),
      eq(starTag.tagId, sql`wanted.value`)
    ),
  };
}

/**
 * Read a preview to apply it. `unchanged` has to hold in the batch that does:
 * the preview is unused, its filters match the same repositories, nobody edited
 * its tags, and the same links are missing and present. Counting them is not
 * enough, because one repository can take the place of another.
 */
export async function openPreview(
  tool: Tool,
  previewId: string,
  connection: AgentConnection
) {
  const isPreview = previewOf(tool, previewId, connection);

  const [row] = await db
    .select({ plan: agentPreview.plan })
    .from(agentPreview)
    .where(isPreview);

  if (!row) {
    throw previewNotFound();
  }

  const { tags, newTags, targets, selection, names, batch } =
    storedPlanSchema.parse(JSON.parse(row.plan));

  const tagsAt = (list: number[]) => list.map((position) => tags[position][0]);

  const links = targets.map(([starId, missing, present]) => ({
    starId,
    missing: tagsAt(missing),
    present: tagsAt(present),
  }));

  const missing = linksIn(links, "missing");
  const present = linksIn(links, "present");
  const known = tags.filter(([, revision]) => revision !== null);

  return {
    plan: {
      targets: links.map((target) => ({
        starId: target.starId,
        tagIds: [...target.missing, ...target.present],
      })),
      newTags,
      // The continuation lifetime begins with the first committed batch.
      batch: batch?.selection ? { ...batch, createdAt: new Date() } : batch,
    },
    unchanged: and(
      filterPermission(selection, connection),
      exists(
        db.select({ id: agentPreview.id }).from(agentPreview).where(isPreview)
      ),
      sql`(select count(*) from json_each(${JSON.stringify(known)}) as known cross join ${userTag} where ${userTag.id} = known.value ->> 0 and ${userTag.revision} = known.value ->> 1) = ${known.length}`,
      notExists(
        db
          .select({ starId: starTag.starId })
          .from(missing.rows)
          .crossJoin(starTag)
          .where(missing.isLink)
      ),
      notExists(
        db
          .select({ wanted: sql`wanted.value` })
          .from(present.rows)
          .leftJoin(starTag, present.isLink)
          .where(isNull(starTag.tagId))
      ),
      // A sync may transfer a full name to a different repository, or
      // leave two readable matches after a partial sync.
      names.length
        ? notExists(
            db
              .select({ name: sql`named.value` })
              .from(sql`json_each(${JSON.stringify(names)}) as named`)
              .where(
                sql`(select json_group_array(${star.id}) from ${star} where ${starsReadableNow(connection)} and ${star.fullName} = named.value ->> 1 collate nocase) <> json_array(named.value ->> 0)`
              )
          )
        : undefined,
      selection &&
        (await matchesExactly(
          agentAccess(connection),
          selection,
          batch?.selection ?? { starIds: links.map(({ starId }) => starId) }
        ))
    ),
    discard: db.delete(agentPreview).where(eq(agentPreview.id, previewId)),
  };
}

/**
 * Drop a preview that could not be applied and say why. It never says what is
 * different, because that can be a repository this connection cannot see now.
 */
export async function refusePreview(
  tool: Tool,
  previewId: string,
  connection: AgentConnection
) {
  const dropped = await db
    .delete(agentPreview)
    .where(previewOf(tool, previewId, connection))
    .returning({ id: agentPreview.id });

  return dropped.length ? previewOutdated() : previewNotFound();
}

function previewOutdated() {
  return new ToolError(
    "preview_outdated",
    "The library changed while preparing or applying this preview. Nothing changed. Make a new one with dryRun and check it again."
  );
}
