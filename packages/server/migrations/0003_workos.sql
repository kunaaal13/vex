CREATE TABLE `workos_sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`workos_session_id` text NOT NULL,
	`sealed_session` text NOT NULL,
	`access_expires_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`challenge` text,
	`redeem_by` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `workos_sessions_provider_idx` ON `workos_sessions` (`workos_session_id`);--> statement-breakpoint
CREATE INDEX `workos_sessions_expiry_idx` ON `workos_sessions` (`expires_at`);--> statement-breakpoint
CREATE INDEX `workos_sessions_redeem_idx` ON `workos_sessions` (`redeem_by`);--> statement-breakpoint
ALTER TABLE `user` ADD `workos_user_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `user_workos_user_id_unique` ON `user` (`workos_user_id`);