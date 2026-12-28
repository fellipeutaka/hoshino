ALTER TABLE `star` ADD `search_name` text;--> statement-breakpoint
ALTER TABLE `star` ADD `search_description` text;--> statement-breakpoint
ALTER TABLE `star` ADD `github_created_at` integer;--> statement-breakpoint
CREATE INDEX `star_user_starredAt_idx` ON `star` (`user_id`,`is_starred`,`starred_at`,`github_repo_id`);--> statement-breakpoint
CREATE INDEX `star_user_stargazersCount_idx` ON `star` (`user_id`,`is_starred`,`stargazers_count`,`github_repo_id`);--> statement-breakpoint
CREATE INDEX `star_user_githubCreatedAt_idx` ON `star` (`user_id`,`is_starred`,`github_created_at`,`github_repo_id`);