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
