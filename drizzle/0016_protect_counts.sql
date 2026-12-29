ALTER TABLE `agent_continuation` ADD `requires_private` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_write_receipt` ADD `requires_private` integer DEFAULT true NOT NULL;