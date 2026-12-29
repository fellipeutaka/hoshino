CREATE TABLE `agent_change_assignment` (
	`change_id` text NOT NULL,
	`star_id` text NOT NULL,
	`tag_id` text NOT NULL,
	`effect` text NOT NULL,
	`linked_by` text,
	`superseded_by` text,
	`undone` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`change_id`, `star_id`, `tag_id`),
	FOREIGN KEY (`change_id`) REFERENCES `agent_change`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_change_assignment_removed_idx` ON `agent_change_assignment` (`star_id`,`tag_id`) WHERE "agent_change_assignment"."effect" = 'removed' and "agent_change_assignment"."undone" = 0;--> statement-breakpoint
ALTER TABLE `agent_change` ADD `repository_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_change` ADD `reversed_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_change` ADD `skipped_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_change_tag` ADD `undone` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `star_tag` ADD `change_id` text;