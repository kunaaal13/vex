CREATE INDEX `user_email_lower_idx` ON `user` (lower("email"));--> statement-breakpoint
CREATE INDEX `workos_revocations_revoked_idx` ON `workos_revocations` (`revoked_at`);--> statement-breakpoint
CREATE INDEX `workos_sessions_user_idx` ON `workos_sessions` (`user_id`);