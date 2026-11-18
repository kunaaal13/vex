CREATE TABLE `workos_revocations` (
	`workos_id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`revoked_at` integer NOT NULL
);
