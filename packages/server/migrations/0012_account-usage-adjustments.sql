CREATE TABLE `account_usage_adjustments` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`at` integer NOT NULL,
	`turns_delta` integer NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`transfer_id` text,
	`retry_at` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `account_usage_adjustments_by_owner` ON `account_usage_adjustments` (`user_id`,`transfer_id`);--> statement-breakpoint
CREATE INDEX `account_usage_adjustments_retry` ON `account_usage_adjustments` (`retry_at`,`at`);--> statement-breakpoint
CREATE TABLE `account_usage_adjustments_applied` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`acknowledged_at` integer
);
--> statement-breakpoint
CREATE INDEX `account_usage_adjustments_ack` ON `account_usage_adjustments_applied` (`acknowledged_at`);