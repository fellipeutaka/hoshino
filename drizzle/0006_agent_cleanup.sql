DROP INDEX `oauth_refresh_token_consent_idx`;--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_expiresAt_idx` ON `oauth_refresh_token` (`expires_at`);--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_replay_idx` ON `oauth_refresh_token` (`rotation_replay_expires_at`) WHERE "oauth_refresh_token"."rotation_replay_response" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `oauth_refresh_token_consent_idx` ON `oauth_refresh_token` (`client_id`,`user_id`,`revoked`);--> statement-breakpoint
ALTER TABLE `oauth_client` ADD `last_connected_at` integer;--> statement-breakpoint
CREATE INDEX `oauth_access_token_expiresAt_idx` ON `oauth_access_token` (`expires_at`);