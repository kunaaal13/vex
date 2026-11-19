CREATE TABLE `runner_device_pairs` (
	`device_hash` text PRIMARY KEY NOT NULL,
	`user_code_hash` text NOT NULL,
	`caller_hash` text NOT NULL,
	`name` text NOT NULL,
	`expires_at` integer NOT NULL,
	`user_id` text,
	`sealed_token` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `runner_device_pairs_user_code_hash_unique` ON `runner_device_pairs` (`user_code_hash`);--> statement-breakpoint
CREATE INDEX `runner_device_pairs_expiry_idx` ON `runner_device_pairs` (`expires_at`);--> statement-breakpoint
CREATE INDEX `runner_device_pairs_caller_idx` ON `runner_device_pairs` (`caller_hash`,`expires_at`);