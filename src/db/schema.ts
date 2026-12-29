import { relations, sql } from "drizzle-orm";
import {
  customType,
  foreignKey,
  index,
  integer,
  sqliteTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const now = sql`(cast(round(unixepoch('subsec') * 1000) as integer) * 1000)`;

function safeMicroseconds(value: number) {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError("Timestamp exceeds safe integer microseconds");
  }

  return value;
}

// D1 orders imported timestamps at PostgreSQL precision. Only the application
// boundary converts them to JavaScript Dates with millisecond precision.
const timestamp = customType<{ data: Date; driverData: number }>({
  dataType: () => "integer",
  toDriver: (date) => safeMicroseconds(date.getTime() * 1000),
  fromDriver: (value) => new Date(Math.floor(safeMicroseconds(value) / 1000)),
});

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .default(false)
    .notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").default(now).notNull(),
  updatedAt: timestamp("updated_at")
    .default(now)
    .$onUpdate(() => new Date())
    .notNull(),
});

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").default(now).notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("account_providerId_accountId_uidx").on(
      table.providerId,
      table.accountId
    ),
    index("account_userId_idx").on(table.userId),
  ]
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").default(now).notNull(),
    updatedAt: timestamp("updated_at")
      .default(now)
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)]
);

const repositoryVisibilities = ["public", "private", "internal"] as const;

export type RepositoryVisibility = (typeof repositoryVisibilities)[number];

// FR-002: manual sync — GitHub starred repos, upserted per authenticated user.
export const star = sqliteTable(
  "star",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    githubRepoId: integer("github_repo_id").notNull(),
    name: text("name").notNull(),
    fullName: text("full_name").notNull(),
    ownerLogin: text("owner_login").notNull(),
    description: text("description"),
    searchName: text("search_name"),
    searchDescription: text("search_description"),
    htmlUrl: text("html_url").notNull(),
    language: text("language"),
    // GitHub's raw flag, also set on internal repositories. Use visibility to
    // decide who can see a repository.
    isPrivate: integer("is_private", { mode: "boolean" }).notNull(),
    // Null until a manual sync supplies consistent evidence.
    visibility: text("visibility", { enum: repositoryVisibilities }),
    isFork: integer("is_fork", { mode: "boolean" }).notNull(),
    isTemplate: integer("is_template", { mode: "boolean" }),
    isArchived: integer("is_archived", { mode: "boolean" }).notNull(),
    isMirror: integer("is_mirror", { mode: "boolean" }),
    isSponsorable: integer("is_sponsorable", { mode: "boolean" }),
    stargazersCount: integer("stargazers_count").notNull(),
    githubCreatedAt: timestamp("github_created_at"),
    starredAt: timestamp("starred_at").notNull(),
    isStarred: integer("is_starred", { mode: "boolean" })
      .default(true)
      .notNull(),
    syncId: text("sync_id"),
    syncedAt: timestamp("synced_at").default(now).notNull(),
  },
  (table) => [
    uniqueIndex("star_id_userId_idx").on(table.id, table.userId),
    uniqueIndex("star_userId_githubRepoId_idx").on(
      table.userId,
      table.githubRepoId
    ),
    // GitHub names ignore case. Compare with the same collation to use this.
    index("star_user_fullName_idx").on(
      table.userId,
      sql`${table.fullName} collate nocase`
    ),
    index("star_user_starredAt_idx").on(
      table.userId,
      table.isStarred,
      table.starredAt,
      table.githubRepoId
    ),
    index("star_user_stargazersCount_idx").on(
      table.userId,
      table.isStarred,
      table.stargazersCount,
      table.githubRepoId
    ),
    index("star_user_githubCreatedAt_idx").on(
      table.userId,
      table.isStarred,
      table.githubCreatedAt,
      table.githubRepoId
    ),
    // Empty after a sync, so a text search finds no unfolded names for free.
    index("star_user_unfolded_idx")
      .on(table.userId, table.isStarred)
      .where(sql`${table.searchName} is null`),
  ]
);

// The outcome of the latest committed manual sync. No row means none recorded.
export const syncOutcome = sqliteTable("sync_outcome", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  lastSyncStatus: text("last_sync_status", {
    enum: ["complete", "partial"],
  }).notNull(),
  lastSyncedAt: timestamp("last_synced_at").notNull(),
  lastCompleteSyncAt: timestamp("last_complete_sync_at"),
  // Legacy nullable column from 0012. Refusals must never depend on it.
  repositoryCount: integer("repository_count"),
});

export const userTag = sqliteTable(
  "user_tag",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    // Goes up with every edit, on the web or by an agent. Undo compares it to
    // tell whether someone changed the tag since, even back to the same name.
    revision: integer("revision").default(1).notNull(),
    createdAt: timestamp("created_at").default(now).notNull(),
    updatedAt: timestamp("updated_at")
      .default(now)
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("user_tag_userId_idx").on(table.userId),
    uniqueIndex("user_tag_id_userId_idx").on(table.id, table.userId),
    uniqueIndex("user_tag_userId_normalizedName_idx").on(
      table.userId,
      table.normalizedName
    ),
  ]
);

export const starTag = sqliteTable(
  "star_tag",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    starId: text("star_id").notNull(),
    tagId: text("tag_id").notNull(),
    createdAt: timestamp("created_at").default(now).notNull(),
    // The agent change that added this link, or null when the user did. Undo
    // removes only its own links, so one added again later stays. History can
    // expire first, so this is not a foreign key.
    changeId: text("change_id"),
  },
  (table) => [
    primaryKey({ columns: [table.starId, table.tagId] }),
    index("star_tag_tagId_idx").on(table.tagId),
    foreignKey({
      name: "star_tag_star_owner_fk",
      columns: [table.starId, table.userId],
      foreignColumns: [star.id, star.userId],
    }).onDelete("cascade"),
    foreignKey({
      name: "star_tag_tag_owner_fk",
      columns: [table.tagId, table.userId],
      foreignColumns: [userTag.id, userTag.userId],
    }).onDelete("cascade"),
  ]
);

// OAuth records for agent connections. Field names follow Better Auth's OAuth
// provider, which stores lists and JSON as text on SQLite.
export const oauthClient = sqliteTable("oauth_client", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull().unique(),
  clientSecret: text("client_secret"),
  clientDiscoveryId: text("client_discovery_id"),
  disabled: integer("disabled", { mode: "boolean" }).default(false),
  skipConsent: integer("skip_consent", { mode: "boolean" }),
  enableEndSession: integer("enable_end_session", { mode: "boolean" }),
  subjectType: text("subject_type"),
  scopes: text("scopes"),
  clientCredentialsScopes: text("client_credentials_scopes"),
  userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
  name: text("name"),
  uri: text("uri"),
  icon: text("icon"),
  contacts: text("contacts"),
  tos: text("tos"),
  policy: text("policy"),
  softwareId: text("software_id"),
  softwareVersion: text("software_version"),
  softwareStatement: text("software_statement"),
  redirectUris: text("redirect_uris").notNull(),
  postLogoutRedirectUris: text("post_logout_redirect_uris"),
  backchannelLogoutUri: text("backchannel_logout_uri"),
  backchannelLogoutSessionRequired: integer(
    "backchannel_logout_session_required",
    { mode: "boolean" }
  ),
  tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
  applicationType: text("application_type"),
  jwks: text("jwks"),
  jwksUri: text("jwks_uri"),
  grantTypes: text("grant_types"),
  responseTypes: text("response_types"),
  requirePKCE: integer("require_pkce", { mode: "boolean" }),
  dpopBoundAccessTokens: integer("dpop_bound_access_tokens", {
    mode: "boolean",
  }),
  referenceId: text("reference_id"),
  metadata: text("metadata"),
  // Hoshino's own column: when a signed-in user last answered this client or it
  // last received tokens. Null for registrations nobody ever answered.
  lastConnectedAt: timestamp("last_connected_at"),
});

export const oauthResource = sqliteTable("oauth_resource", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes"),
  customClaims: text("custom_claims"),
  dpopBoundAccessTokensRequired: integer("dpop_bound_access_tokens_required", {
    mode: "boolean",
  }),
  disabled: integer("disabled", { mode: "boolean" }).default(false),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
  policyVersion: integer("policy_version").default(1),
  metadata: text("metadata"),
});

export const oauthClientResource = sqliteTable(
  "oauth_client_resource",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
    metadata: text("metadata"),
    createdAt: timestamp("created_at"),
  },
  (table) => [
    uniqueIndex("oauth_client_resource_uidx").on(
      table.clientId,
      table.resourceId
    ),
  ]
);

// The browser session that approved a connection. Better Auth looks it up by ID
// while redeeming the authorization code, so it lasts only as long as the code.
// It never authenticates a browser.
export const oauthApproval = sqliteTable(
  "oauth_approval",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").default(now).notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    // Better Auth requires these columns. Hoshino leaves them empty to keep
    // cookie tokens and device details out of D1.
    token: text("token"),
    updatedAt: timestamp("updated_at"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
  },
  (table) => [index("oauth_approval_userId_idx").on(table.userId)]
);

// Required by Better Auth's schema check. Every agent client is public, so
// nothing writes signed client assertions here.
export const oauthClientAssertion = sqliteTable("oauth_client_assertion", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
});

// One row per agent connection: the live grant of one client to one library.
export const oauthConsent = sqliteTable(
  "oauth_consent",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    resources: text("resources"),
    requestedUserInfoClaims: text("requested_user_info_claims"),
    scopes: text("scopes").notNull(),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    // Hoshino's own column: when the agent last used the connection, up to 15
    // minutes behind. Null until its first request.
    lastUsedAt: timestamp("last_used_at"),
  },
  (table) => [
    // The parent key of every token. Deleting the grant deletes its tokens, and
    // a renewal that raced the revocation cannot store new ones.
    uniqueIndex("oauth_consent_clientId_userId_uidx").on(
      table.clientId,
      table.userId
    ),
    index("oauth_consent_userId_idx").on(table.userId),
  ]
);

export const oauthRefreshToken = sqliteTable(
  "oauth_refresh_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id").notNull(),
    userId: text("user_id").notNull(),
    // An ID without a foreign key: connections outlive browser sessions.
    sessionId: text("session_id"),
    // The original grant, even if the same user and client reconnect.
    referenceId: text("reference_id")
      .notNull()
      .references(() => oauthConsent.id, { onDelete: "cascade" }),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources"),
    requestedUserInfoClaims: text("requested_user_info_claims"),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull(),
    revoked: timestamp("revoked"),
    rotatedAt: timestamp("rotated_at"),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: timestamp("rotation_replay_expires_at"),
    authTime: timestamp("auth_time"),
    confirmation: text("confirmation"),
    scopes: text("scopes").notNull(),
  },
  (table) => [
    foreignKey({
      name: "oauth_refresh_token_consent_fk",
      columns: [table.clientId, table.userId],
      foreignColumns: [oauthConsent.clientId, oauthConsent.userId],
    }).onDelete("cascade"),
    index("oauth_refresh_token_consent_idx").on(
      table.clientId,
      table.userId,
      table.revoked
    ),
    index("oauth_refresh_token_grant_idx").on(table.referenceId),
    index("oauth_refresh_token_expiresAt_idx").on(table.expiresAt),
    index("oauth_refresh_token_replay_idx")
      .on(table.rotationReplayExpiresAt)
      .where(sql`${table.rotationReplayResponse} IS NOT NULL`),
    index("oauth_refresh_token_code_idx").on(table.authorizationCodeId),
  ]
);

export const oauthAccessToken = sqliteTable(
  "oauth_access_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id").notNull(),
    userId: text("user_id").notNull(),
    sessionId: text("session_id"),
    // The original grant, even if the same user and client reconnect.
    referenceId: text("reference_id")
      .notNull()
      .references(() => oauthConsent.id, { onDelete: "cascade" }),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources"),
    requestedUserInfoClaims: text("requested_user_info_claims"),
    refreshId: text("refresh_id").references(() => oauthRefreshToken.id, {
      onDelete: "cascade",
    }),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull(),
    revoked: timestamp("revoked"),
    confirmation: text("confirmation"),
    scopes: text("scopes").notNull(),
  },
  (table) => [
    foreignKey({
      name: "oauth_access_token_consent_fk",
      columns: [table.clientId, table.userId],
      foreignColumns: [oauthConsent.clientId, oauthConsent.userId],
    }).onDelete("cascade"),
    index("oauth_access_token_grant_idx").on(table.referenceId),
    index("oauth_access_token_expiresAt_idx").on(table.expiresAt),
    index("oauth_access_token_consent_idx").on(table.clientId, table.userId),
    index("oauth_access_token_refreshId_idx").on(table.refreshId),
    index("oauth_access_token_code_idx").on(table.authorizationCodeId),
  ]
);

// The result of each agent write, so a retry returns it and changes nothing.
export const agentWriteReceipt = sqliteTable(
  "agent_write_receipt",
  {
    // Gone with the connection, because only that connection can retry.
    connectionId: text("connection_id")
      .notNull()
      .references(() => oauthConsent.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    // Identifies the exact request without keeping it.
    intentHash: text("intent_hash").notNull(),
    result: text("result").notNull(),
    // Retained even after the targets are gone. Legacy rows fail closed.
    requiresPrivate: integer("requires_private", { mode: "boolean" })
      .default(true)
      .notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.connectionId, table.idempotencyKey] }),
    index("agent_write_receipt_createdAt_idx").on(table.createdAt),
  ]
);

// Batches an agent asked to see before applying them. Nothing here has happened
// yet, and nothing here is history.
export const agentPreview = sqliteTable(
  "agent_preview",
  {
    // Not a secret: only the connection that made the preview can use it.
    id: text("id").primaryKey(),
    // Gone with the connection, so revoking it also withdraws its previews.
    connectionId: text("connection_id")
      .notNull()
      .references(() => oauthConsent.id, { onDelete: "cascade" }),
    operation: text("operation", {
      enum: ["assign_tags", "unassign_tags"],
    }).notNull(),
    // The exact links and new tags, in the compact format of `previews.ts`.
    plan: text("plan").notNull(),
    // Erased when used, or with the first preview after its five minutes.
    createdAt: timestamp("created_at").notNull(),
  },
  (table) => [
    index("agent_preview_connectionId_idx").on(table.connectionId),
    index("agent_preview_createdAt_idx").on(table.createdAt),
  ]
);

// Changes to a whole tag that wait for the owner. Nothing here has happened yet.
export const agentConfirmation = sqliteTable(
  "agent_confirmation",
  {
    // Part of the link. It grants nothing: only the owner can open or answer it.
    id: text("id").primaryKey(),
    // Gone with the connection, so revoking it also withdraws its requests.
    connectionId: text("connection_id")
      .notNull()
      .references(() => oauthConsent.id, { onDelete: "cascade" }),
    operation: text("operation", {
      enum: ["rename_tag", "delete_tag"],
    }).notNull(),
    tagId: text("tag_id").notNull(),
    tagName: text("tag_name").notNull(),
    // Only for a rename.
    newName: text("new_name"),
    // The tag and its assignments when the agent asked: its revision and the
    // sorted JSON list of its star IDs. Approval needs both to be the same.
    // Agents never see the list, and it is erased once nothing can compare it.
    revision: integer("revision").notNull(),
    assignedStars: text("assigned_stars"),
    createdAt: timestamp("created_at").notNull(),
    // The owner's answer. Without one, a request ends 15 minutes after it began.
    decision: text("decision", { enum: ["approved", "declined"] }),
    decidedAt: timestamp("decided_at"),
    // The change an approval made.
    changeId: text("change_id"),
  },
  (table) => [
    // Assignment triggers in 0017 clear pending snapshots on the first edit.
    index("agent_confirmation_pending_tag_idx")
      .on(table.tagId)
      .where(sql`${table.assignedStars} is not null`),
    index("agent_confirmation_connectionId_idx").on(table.connectionId),
    index("agent_confirmation_createdAt_idx").on(table.createdAt),
  ]
);

// Selections an agent is still changing, a batch at a time. One row holds the
// whole selection, so moving on writes one row whatever its size.
export const agentContinuation = sqliteTable(
  "agent_continuation",
  {
    id: text("id").primaryKey(),
    // Gone with the connection, because only that connection can continue.
    connectionId: text("connection_id")
      .notNull()
      .references(() => oauthConsent.id, { onDelete: "cascade" }),
    operation: text("operation", {
      enum: ["assign_tags", "unassign_tags"],
    }).notNull(),
    // JSON with the GitHub IDs and the tags, as they were at the first batch.
    // Erased by the last batch.
    selection: text("selection"),
    // Retained even after the targets are gone. Legacy rows fail closed.
    requiresPrivate: integer("requires_private", { mode: "boolean" })
      .default(true)
      .notNull(),
    total: integer("total").notNull(),
    // Number of repositories processed in committed batches.
    position: integer("position").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (table) => [
    index("agent_continuation_connectionId_idx").on(table.connectionId),
    index("agent_continuation_createdAt_idx").on(table.createdAt),
  ]
);

// What agents changed, for the owner to review and undo. Each row describes the
// connection itself, because history outlives it.
export const agentChange = sqliteTable(
  "agent_change",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientName: text("client_name").notNull(),
    connectedAt: timestamp("connected_at").notNull(),
    operation: text("operation", {
      enum: [
        "create_tag",
        "assign_tags",
        "unassign_tags",
        "rename_tag",
        "delete_tag",
      ],
    }).notNull(),
    createdAt: timestamp("created_at").notNull(),
    undoneAt: timestamp("undone_at"),
    // Counted once, so listing history does not read every assignment again.
    /** Repositories whose tags changed. */
    repositoryCount: integer("repository_count").default(0).notNull(),
    /** Assignments that undo reversed, and those it left as they were. */
    reversedCount: integer("reversed_count").default(0).notNull(),
    skippedCount: integer("skipped_count").default(0).notNull(),
  },
  (table) => [
    index("agent_change_userId_createdAt_idx").on(
      table.userId,
      table.createdAt,
      table.id
    ),
    index("agent_change_createdAt_idx").on(table.createdAt),
  ]
);

// The tags a change affected. No foreign key to the tag: history has to outlive
// it. The ID also tells a tag apart from a later one with the same name.
export const agentChangeTag = sqliteTable(
  "agent_change_tag",
  {
    changeId: text("change_id")
      .notNull()
      .references(() => agentChange.id, { onDelete: "cascade" }),
    tagId: text("tag_id").notNull(),
    // The tag's name right after this change, or the last one of a deleted tag.
    name: text("name").notNull(),
    // Only for a renamed tag: the name to go back to.
    previousName: text("previous_name"),
    // What happened to the tag itself. "none" when only its links changed.
    effect: text("effect", {
      enum: ["created", "renamed", "deleted", "none"],
    }).notNull(),
    // The tag's revision right after this change, or the last one if deleted.
    revision: integer("revision").notNull(),
    undone: integer("undone", { mode: "boolean" }).default(false).notNull(),
    // Present at undo and left in place, even if later deleted.
    kept: integer("kept", { mode: "boolean" }).default(false).notNull(),
  },
  (table) => [primaryKey({ columns: [table.changeId, table.tagId] })]
);

// Links changed by a batch or affected by a global rename or deletion.
// A rename records impact only. Undo of a rename never edits assignments.
// No foreign keys to the tag or repository: history has to outlive the tag, and
// repositories are only deleted with the account, which deletes this too.
export const agentChangeAssignment = sqliteTable(
  "agent_change_assignment",
  {
    changeId: text("change_id")
      .notNull()
      .references(() => agentChange.id, { onDelete: "cascade" }),
    starId: text("star_id").notNull(),
    tagId: text("tag_id").notNull(),
    effect: text("effect", { enum: ["added", "removed", "renamed"] }).notNull(),
    /** The change_id of the removed link, so undo can put it back. */
    linkedBy: text("linked_by"),
    // A removed link leaves nothing to compare with. Whoever adds it again
    // writes this in the same batch: a change ID, or "web" for the user.
    supersededBy: text("superseded_by"),
    undone: integer("undone", { mode: "boolean" }).default(false).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.changeId, table.starId, table.tagId] }),
    // Finds the removals that adding a link supersedes. Queries have to repeat
    // this condition word for word to use it.
    index("agent_change_assignment_removed_idx")
      .on(table.starId, table.tagId)
      .where(sql`${table.effect} = 'removed' and ${table.undone} = 0`),
  ]
);

export const userRelations = relations(user, ({ many }) => ({
  accounts: many(account),
  stars: many(star),
  tags: many(userTag),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

export const starRelations = relations(star, ({ one, many }) => ({
  user: one(user, {
    fields: [star.userId],
    references: [user.id],
  }),
  tagAssignments: many(starTag),
}));

export const userTagRelations = relations(userTag, ({ one, many }) => ({
  user: one(user, {
    fields: [userTag.userId],
    references: [user.id],
  }),
  assignments: many(starTag),
}));

export const agentChangeRelations = relations(agentChange, ({ many }) => ({
  tags: many(agentChangeTag),
  assignments: many(agentChangeAssignment),
}));

export const agentChangeAssignmentRelations = relations(
  agentChangeAssignment,
  ({ one }) => ({
    change: one(agentChange, {
      fields: [agentChangeAssignment.changeId],
      references: [agentChange.id],
    }),
    star: one(star, {
      fields: [agentChangeAssignment.starId],
      references: [star.id],
    }),
  })
);

export const agentChangeTagRelations = relations(agentChangeTag, ({ one }) => ({
  change: one(agentChange, {
    fields: [agentChangeTag.changeId],
    references: [agentChange.id],
  }),
}));

export const starTagRelations = relations(starTag, ({ one }) => ({
  star: one(star, {
    fields: [starTag.starId],
    references: [star.id],
  }),
  tag: one(userTag, {
    fields: [starTag.tagId],
    references: [userTag.id],
  }),
}));
