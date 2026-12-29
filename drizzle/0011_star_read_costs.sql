ALTER TABLE `sync_outcome` ADD `repository_count` integer;--> statement-breakpoint
CREATE INDEX `star_user_unfolded_idx` ON `star` (`user_id`,`is_starred`) WHERE "star"."search_name" is null;