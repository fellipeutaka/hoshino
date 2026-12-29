import { and, asc, eq, exists, isNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import { env } from "#/config/env.ts";
import { failedConstraint } from "#/db/failed-constraint.ts";
import { db } from "#/db/index.ts";
import {
  agentConfirmation,
  oauthClient,
  oauthConsent,
  star,
  starTag,
  userTag,
} from "#/db/schema.ts";
import {
  findUserTag,
  isTagNameConflict,
  updateUserTagName,
} from "#/server/tags/user-tag.ts";
import type { UserTagSummary } from "#/server/tags/user-tag.ts";

import { clientDisplayName, hasPermission } from "./access.ts";
import type { AgentConnection } from "./access.ts";
import { connectionEnded } from "./connections.ts";
import { recordChange } from "./history.ts";
import { answerable, confirmationLifetime, retained } from "./retention.ts";
import { enabledPermissions } from "./scopes.ts";
import { deleteRecordedTag, recordTagImpact } from "./tag-deletion.ts";

/** A change to a whole tag that only its owner can approve. */
export interface ProposedChange {
  operation: (typeof agentConfirmation.$inferSelect)["operation"];
  tag: UserTagSummary;
  newName?: string;
}

const expiryOf = (createdAt: Date) =>
  new Date(createdAt.getTime() + confirmationLifetime);

/** The repositories a tag is on, including those no agent can see. */
function assignedStars(tagId: string | SQLiteColumn) {
  return sql`(select json_group_array(${starTag.starId} order by ${starTag.starId}) from ${starTag} where ${starTag.tagId} = ${tagId})`;
}

/**
 * Ask the owner to approve a change. Commit the statement with `writeOnce`, so
 * a retry gets the same link. It fails if the tag has changed since it was read.
 */
export function requestConfirmation(
  { connectionId, userId }: AgentConnection,
  { operation, tag, newName }: ProposedChange
) {
  const id = crypto.randomUUID();
  const createdAt = new Date();

  return {
    result: {
      status: "pending_confirmation" as const,
      confirmationId: id,
      url: new URL(`/settings/confirmations/${id}`, env.BETTER_AUTH_URL).href,
      expiresAt: expiryOf(createdAt).toISOString(),
    },
    statements: [
      db.insert(agentConfirmation).values({
        id,
        connectionId,
        operation,
        tagId: tag.id,
        tagName: tag.name,
        newName,
        revision: sql`${db
          .select({ revision: userTag.revision })
          .from(userTag)
          .where(
            and(
              eq(userTag.id, tag.id),
              eq(userTag.userId, userId),
              eq(userTag.name, tag.name)
            )
          )}`,
        assignedStars: assignedStars(tag.id),
        createdAt,
      }),
    ],
  };
}

const isAnswerable = answerable(agentConfirmation.createdAt).mapWith(Boolean);

function statusOf({
  decision,
  isOpen,
}: Pick<typeof agentConfirmation.$inferSelect, "decision"> & {
  isOpen: boolean;
}) {
  return decision ?? (isOpen ? ("pending" as const) : ("expired" as const));
}

/**
 * What the connection that made a request may know about it. A request that can
 * no longer be approved as it is stays pending until it expires. Ending it
 * early would tell the agent that something it cannot see has changed.
 */
export async function requestStatus(
  { connectionId }: AgentConnection,
  confirmationId: string
) {
  const [request] = await db
    .select({
      decision: agentConfirmation.decision,
      isOpen: isAnswerable,
      createdAt: agentConfirmation.createdAt,
      changeId: agentConfirmation.changeId,
    })
    .from(agentConfirmation)
    .where(
      and(
        eq(agentConfirmation.id, confirmationId),
        eq(agentConfirmation.connectionId, connectionId),
        retained(agentConfirmation.createdAt)
      )
    );

  return (
    request && {
      status: statusOf(request),
      expiresAt: expiryOf(request.createdAt),
      changeId: request.changeId,
    }
  );
}

/** The user's request, if its connection still exists. */
const requestOf = (userId: string, confirmationId: string) =>
  and(
    eq(agentConfirmation.id, confirmationId),
    eq(oauthConsent.userId, userId),
    retained(agentConfirmation.createdAt)
  );

/** Match a live connection that can change tags now. */
const canChangeTags = () =>
  sql`(${hasPermission("tags:write")} and not ${connectionEnded()})`;

/** Match a request whose tag and assignments are as they were when asked. */
// The first assignment edit clears the snapshot permanently, including
// when the owner or an undo later puts exactly the same links back.
const isUnchanged = sql`(${agentConfirmation.assignedStars} is not null and ${agentConfirmation.revision} = ${userTag.revision} and ${agentConfirmation.assignedStars} = ${assignedStars(agentConfirmation.tagId)})`;

const tagOfRequest = and(
  eq(userTag.id, agentConfirmation.tagId),
  eq(userTag.userId, oauthConsent.userId)
);

const writesEnabled = enabledPermissions.includes("tags:write");

/** What keeps a request from being approved while it is still open. */
async function problemOf(
  userId: string,
  request: Parameters<typeof statusOf>[0] & {
    isPermitted: boolean;
    isDeleted: boolean;
    isUnchanged: boolean;
    tagId: string;
    newName: string | null;
  }
) {
  if (statusOf(request) !== "pending") {
    return null;
  }

  if (!writesEnabled || !request.isPermitted) {
    return "not_permitted" as const;
  }

  if (request.isDeleted) {
    return "deleted" as const;
  }

  if (!request.isUnchanged) {
    return "changed" as const;
  }

  const holder =
    request.newName === null
      ? undefined
      : await findUserTag(userId, request.newName);

  return holder && holder.id !== request.tagId ? ("name_taken" as const) : null;
}

/**
 * Describe a request to its owner, with every repository it affects. `problem`
 * tells why a pending request cannot be approved as things are now.
 */
export async function findConfirmation(userId: string, confirmationId: string) {
  const [[request], repositories] = await db.batch([
    db
      .select({
        id: agentConfirmation.id,
        operation: agentConfirmation.operation,
        clientName: oauthClient.name,
        // D1 batches merge columns that share a name, so give this its own.
        connectedAt: sql`${oauthConsent.createdAt}`
          .mapWith(oauthConsent.createdAt)
          .as("connected_at"),
        requestedAt: agentConfirmation.createdAt,
        tagId: agentConfirmation.tagId,
        tagName: agentConfirmation.tagName,
        newName: agentConfirmation.newName,
        decision: agentConfirmation.decision,
        isOpen: isAnswerable.as("is_open"),
        isPermitted: canChangeTags().mapWith(Boolean).as("is_permitted"),
        isDeleted: sql`${isNull(userTag.id)}`.mapWith(Boolean).as("is_deleted"),
        isUnchanged: isUnchanged.mapWith(Boolean).as("is_unchanged"),
      })
      .from(agentConfirmation)
      .innerJoin(
        oauthConsent,
        eq(oauthConsent.id, agentConfirmation.connectionId)
      )
      .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
      .leftJoin(userTag, tagOfRequest)
      .where(requestOf(userId, confirmationId)),
    db
      .select({
        githubRepoId: star.githubRepoId,
        fullName: star.fullName,
        visibility: star.visibility,
        isActive: star.isStarred,
      })
      .from(starTag)
      .innerJoin(star, eq(star.id, starTag.starId))
      .where(
        and(
          eq(starTag.userId, userId),
          eq(
            starTag.tagId,
            db
              .select({ tagId: agentConfirmation.tagId })
              .from(agentConfirmation)
              .where(
                and(
                  eq(agentConfirmation.id, confirmationId),
                  isNull(agentConfirmation.decision),
                  answerable(agentConfirmation.createdAt)
                )
              )
          )
        )
      )
      .orderBy(sql`${star.fullName} collate nocase`, asc(star.githubRepoId)),
  ]);

  return request
    ? {
        id: request.id,
        operation: request.operation,
        clientName: clientDisplayName(request.clientName),
        connectedAt: request.connectedAt,
        requestedAt: request.requestedAt,
        expiresAt: expiryOf(request.requestedAt),
        tag: { id: request.tagId, name: request.tagName },
        newName: request.newName,
        status: statusOf(request),
        problem: await problemOf(userId, request),
        repositories,
      }
    : undefined;
}

type PendingChange = Pick<
  typeof agentConfirmation.$inferSelect,
  "tagId" | "tagName" | "newName"
>;

interface AppliedChange {
  /** What the history then describes, including the tag's new revision. */
  before?: BatchItem<"sqlite">[];
  tags: Parameters<typeof recordChange>[1]["tags"];
  /** What the history has to describe before it is gone. */
  after?: BatchItem<"sqlite">[];
}

interface Approval {
  changeId: string;
  /** Holds only within the batch that approves the request. */
  approved: SQL;
}

/**
 * How to carry out each kind of request, and what its history says. Every
 * statement must require `approved`.
 */
const apply: Record<
  ProposedChange["operation"],
  (userId: string, change: PendingChange, approval: Approval) => AppliedChange
> = {
  rename_tag: (
    userId,
    { tagId: id, tagName, newName: name },
    { approved, changeId }
  ) => {
    if (name === null) {
      throw new Error("A rename has no new name");
    }

    return {
      before: [updateUserTagName(userId, { id, name }, approved)],
      after: recordTagImpact(userId, changeId, id, approved, "renamed"),
      tags: [{ id, name, previousName: tagName, effect: "renamed" }],
    };
  },
  delete_tag: (userId, { tagId: id, tagName }, { changeId, approved }) => ({
    tags: [{ id, name: tagName, effect: "deleted" }],
    after: deleteRecordedTag(userId, changeId, id, approved),
  }),
};

/** Whether a batch failed because the request could not be approved. */
function isRefusal(error: Error) {
  return (
    failedConstraint(
      error,
      "NOT NULL constraint failed: agent_change.connected_at"
    ) || isTagNameConflict(error)
  );
}

/**
 * Approve a request and carry it out, or change nothing. One batch checks the
 * owner, the connection, its permission, the time, the tag and its assignments
 * and applies the change, so nothing can slip between. Returns the request as
 * it is afterwards, also when it could not be approved.
 */
export async function approveConfirmation(
  userId: string,
  confirmationId: string
) {
  // These never change, so reading them before the batch is safe.
  const [request] = await db
    .select({
      connectionId: agentConfirmation.connectionId,
      clientName: oauthClient.name,
      operation: agentConfirmation.operation,
      tagId: agentConfirmation.tagId,
      tagName: agentConfirmation.tagName,
      newName: agentConfirmation.newName,
    })
    .from(agentConfirmation)
    .innerJoin(
      oauthConsent,
      eq(oauthConsent.id, agentConfirmation.connectionId)
    )
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(requestOf(userId, confirmationId));

  if (request && writesEnabled) {
    const { connectionId, operation } = request;
    const changeId = crypto.randomUUID();
    const isRequest = eq(agentConfirmation.id, confirmationId);

    // Only this approval has this change ID, so a replay cannot match.
    const approved = exists(
      db
        .select({ id: agentConfirmation.id })
        .from(agentConfirmation)
        .where(and(isRequest, eq(agentConfirmation.changeId, changeId)))
    );

    const {
      before = [],
      tags,
      after = [],
    } = apply[operation](userId, request, { changeId, approved });

    try {
      await db.batch([
        db
          .update(agentConfirmation)
          .set({
            decision: "approved",
            decidedAt: new Date(),
            changeId,
            assignedStars: null,
          })
          .where(
            and(
              isRequest,
              isNull(agentConfirmation.decision),
              answerable(agentConfirmation.createdAt),
              exists(
                db
                  .select({ id: oauthConsent.id })
                  .from(oauthConsent)
                  .innerJoin(userTag, tagOfRequest)
                  .where(
                    and(
                      eq(oauthConsent.id, agentConfirmation.connectionId),
                      eq(oauthConsent.userId, userId),
                      canChangeTags(),
                      isUnchanged
                    )
                  )
              )
            )
          ),
        ...before,
        // Fails the whole batch unless the statement above approved it.
        ...recordChange(
          {
            connectionId,
            clientName: clientDisplayName(request.clientName),
            userId,
          },
          { id: changeId, operation, tags },
          approved
        ),
        ...after,
      ]);
    } catch (error) {
      if (!(error instanceof Error && isRefusal(error))) {
        throw error;
      }
    }
  }

  return await findConfirmation(userId, confirmationId);
}

/** Decline a request the owner has not answered. Returns it as it is then. */
export async function declineConfirmation(
  userId: string,
  confirmationId: string
) {
  await db
    .update(agentConfirmation)
    .set({ decision: "declined", decidedAt: new Date(), assignedStars: null })
    .where(
      and(
        eq(agentConfirmation.id, confirmationId),
        isNull(agentConfirmation.decision),
        answerable(agentConfirmation.createdAt),
        exists(
          db
            .select({ id: oauthConsent.id })
            .from(oauthConsent)
            .where(
              and(
                eq(oauthConsent.id, agentConfirmation.connectionId),
                eq(oauthConsent.userId, userId)
              )
            )
        )
      )
    );

  return await findConfirmation(userId, confirmationId);
}
