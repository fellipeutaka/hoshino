import { relations } from "drizzle-orm";
import {
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_userId_idx").on(table.userId)]
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    issuer: text("issuer").notNull(),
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
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("account_issuer_accountId_uidx").on(
      table.issuer,
      table.accountId
    ),
    index("account_userId_idx").on(table.userId),
  ]
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)]
);

// FR-002: manual sync — GitHub starred repos, upserted per authenticated user.
export const star = pgTable(
  "star",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    githubRepoId: bigint("github_repo_id", { mode: "number" }).notNull(),
    name: text("name").notNull(),
    fullName: text("full_name").notNull(),
    ownerLogin: text("owner_login").notNull(),
    description: text("description"),
    htmlUrl: text("html_url").notNull(),
    language: text("language"),
    isPrivate: boolean("is_private").notNull(),
    isFork: boolean("is_fork").notNull(),
    isTemplate: boolean("is_template"),
    isArchived: boolean("is_archived").notNull(),
    isMirror: boolean("is_mirror"),
    isSponsorable: boolean("is_sponsorable"),
    stargazersCount: integer("stargazers_count").notNull(),
    starredAt: timestamp("starred_at").notNull(),
    isStarred: boolean("is_starred").default(true).notNull(),
    syncedAt: timestamp("synced_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("star_id_userId_idx").on(table.id, table.userId),
    uniqueIndex("star_userId_githubRepoId_idx").on(
      table.userId,
      table.githubRepoId
    ),
  ]
);

export const userTag = pgTable(
  "user_tag",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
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

export const starTag = pgTable(
  "star_tag",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    starId: text("star_id").notNull(),
    tagId: text("tag_id").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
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
  sessions: many(session),
  accounts: many(account),
  stars: many(star),
  tags: many(userTag),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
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
