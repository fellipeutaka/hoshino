-- Pre-release tokens have no proof of their original grant. Require fresh authorization.
CREATE TABLE `__new_oauth_access_token` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`client_id` text NOT NULL,
	`user_id` text NOT NULL,
	`session_id` text,
	`reference_id` text NOT NULL,
	`authorization_code_id` text,
	`resources` text,
	`requested_user_info_claims` text,
	`refresh_id` text,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`revoked` integer,
	`confirmation` text,
	`scopes` text NOT NULL,
	FOREIGN KEY (`reference_id`) REFERENCES `oauth_consent`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`refresh_id`) REFERENCES `oauth_refresh_token`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`,`user_id`) REFERENCES `oauth_consent`(`client_id`,`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
DROP TABLE `oauth_access_token`;--> statement-breakpoint
ALTER TABLE `__new_oauth_access_token` RENAME TO `oauth_access_token`;--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_access_token_token_unique` ON `oauth_access_token` (`token`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_grant_idx` ON `oauth_access_token` (`reference_id`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_expiresAt_idx` ON `oauth_access_token` (`expires_at`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_consent_idx` ON `oauth_access_token` (`client_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_refreshId_idx` ON `oauth_access_token` (`refresh_id`);--> statement-breakpoint
CREATE INDEX `oauth_access_token_code_idx` ON `oauth_access_token` (`authorization_code_id`);--> statement-breakpoint
CREATE TABLE `__new_oauth_refresh_token` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`client_id` text NOT NULL,
	`user_id` text NOT NULL,
	`session_id` text,
	`reference_id` text NOT NULL,
	`authorization_code_id` text,
	`resources` text,
	`requested_user_info_claims` text,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`revoked` integer,
	`rotated_at` integer,
	`rotation_replay_response` text,
	`rotation_replay_expires_at` integer,
	`auth_time` integer,
	`confirmation` text,
	`scopes` text NOT NULL,
	FOREIGN KEY (`reference_id`) REFERENCES `oauth_consent`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`,`user_id`) REFERENCES `oauth_consent`(`client_id`,`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
DROP TABLE `oauth_refresh_token`;--> statement-breakpoint
ALTER TABLE `__new_oauth_refresh_token` RENAME TO `oauth_refresh_token`;--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_refresh_token_token_unique` ON `oauth_refresh_token` (`token`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_consent_idx` ON `oauth_refresh_token` (`client_id`,`user_id`,`revoked`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_grant_idx` ON `oauth_refresh_token` (`reference_id`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_expiresAt_idx` ON `oauth_refresh_token` (`expires_at`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_replay_idx` ON `oauth_refresh_token` (`rotation_replay_expires_at`) WHERE "oauth_refresh_token"."rotation_replay_response" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_code_idx` ON `oauth_refresh_token` (`authorization_code_id`);