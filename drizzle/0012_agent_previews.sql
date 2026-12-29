CREATE TABLE `agent_preview` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`operation` text NOT NULL,
	`plan` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `oauth_consent`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_preview_connectionId_idx` ON `agent_preview` (`connection_id`);--> statement-breakpoint
CREATE INDEX `agent_preview_createdAt_idx` ON `agent_preview` (`created_at`);