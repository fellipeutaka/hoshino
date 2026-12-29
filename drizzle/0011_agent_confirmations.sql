CREATE TABLE `agent_confirmation` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`operation` text NOT NULL,
	`tag_id` text NOT NULL,
	`tag_name` text NOT NULL,
	`new_name` text,
	`revision` integer NOT NULL,
	`assigned_stars` text,
	`created_at` integer NOT NULL,
	`decision` text,
	`decided_at` integer,
	`change_id` text,
	FOREIGN KEY (`connection_id`) REFERENCES `oauth_consent`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_confirmation_connectionId_idx` ON `agent_confirmation` (`connection_id`);--> statement-breakpoint
CREATE INDEX `agent_confirmation_createdAt_idx` ON `agent_confirmation` (`created_at`);--> statement-breakpoint
ALTER TABLE `agent_change_tag` ADD `previous_name` text;