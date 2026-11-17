CREATE TABLE `bot_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`creator_user_id` text NOT NULL,
	`creator_name` text NOT NULL,
	`source_bot_id` integer NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`template` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`creator_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bot_templates_source_idx` ON `bot_templates` (`creator_user_id`,`source_bot_id`);--> statement-breakpoint
CREATE INDEX `bot_templates_updated_idx` ON `bot_templates` (`updated_at`);