CREATE TABLE `sync_outcome` (
	`user_id` text PRIMARY KEY NOT NULL,
	`last_sync_status` text NOT NULL,
	`last_synced_at` integer NOT NULL,
	`last_complete_sync_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
