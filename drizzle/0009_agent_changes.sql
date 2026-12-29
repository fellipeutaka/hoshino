CREATE TABLE `agent_change` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`client_name` text NOT NULL,
	`connected_at` integer NOT NULL,
	`operation` text NOT NULL,
	`created_at` integer NOT NULL,
	`undone_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_change_userId_createdAt_idx` ON `agent_change` (`user_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `agent_change_createdAt_idx` ON `agent_change` (`created_at`);--> statement-breakpoint
CREATE TABLE `agent_change_tag` (
	`change_id` text NOT NULL,
	`tag_id` text NOT NULL,
	`name` text NOT NULL,
	`effect` text NOT NULL,
	`revision` integer NOT NULL,
	PRIMARY KEY(`change_id`, `tag_id`),
	FOREIGN KEY (`change_id`) REFERENCES `agent_change`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `agent_write_receipt` (
	`connection_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`intent_hash` text NOT NULL,
	`result` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`connection_id`, `idempotency_key`),
	FOREIGN KEY (`connection_id`) REFERENCES `oauth_consent`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_write_receipt_createdAt_idx` ON `agent_write_receipt` (`created_at`);--> statement-breakpoint
ALTER TABLE `user_tag` ADD `revision` integer DEFAULT 1 NOT NULL;