CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`issuer` text NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer) * 1000) NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_issuer_accountId_uidx` ON `account` (`issuer`,`account_id`);--> statement-breakpoint
CREATE INDEX `account_userId_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `star` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`github_repo_id` integer NOT NULL,
	`name` text NOT NULL,
	`full_name` text NOT NULL,
	`owner_login` text NOT NULL,
	`description` text,
	`html_url` text NOT NULL,
	`language` text,
	`is_private` integer NOT NULL,
	`is_fork` integer NOT NULL,
	`is_template` integer,
	`is_archived` integer NOT NULL,
	`is_mirror` integer,
	`is_sponsorable` integer,
	`stargazers_count` integer NOT NULL,
	`starred_at` integer NOT NULL,
	`is_starred` integer DEFAULT true NOT NULL,
	`sync_id` text,
	`synced_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer) * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `star_id_userId_idx` ON `star` (`id`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `star_userId_githubRepoId_idx` ON `star` (`user_id`,`github_repo_id`);--> statement-breakpoint
CREATE TABLE `star_tag` (
	`user_id` text NOT NULL,
	`star_id` text NOT NULL,
	`tag_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer) * 1000) NOT NULL,
	PRIMARY KEY(`star_id`, `tag_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`star_id`,`user_id`) REFERENCES `star`(`id`,`user_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`,`user_id`) REFERENCES `user_tag`(`id`,`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `star_tag_tagId_idx` ON `star_tag` (`tag_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer) * 1000) NOT NULL,
	`updated_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer) * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `user_tag` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`normalized_name` text NOT NULL,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer) * 1000) NOT NULL,
	`updated_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer) * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `user_tag_userId_idx` ON `user_tag` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_tag_id_userId_idx` ON `user_tag` (`id`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_tag_userId_normalizedName_idx` ON `user_tag` (`user_id`,`normalized_name`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer) * 1000) NOT NULL,
	`updated_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer) * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);