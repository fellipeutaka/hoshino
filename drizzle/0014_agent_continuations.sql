CREATE TABLE `agent_continuation` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`operation` text NOT NULL,
	`selection` text,
	`total` integer NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `oauth_consent`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_continuation_connectionId_idx` ON `agent_continuation` (`connection_id`);--> statement-breakpoint
CREATE INDEX `agent_continuation_createdAt_idx` ON `agent_continuation` (`created_at`);