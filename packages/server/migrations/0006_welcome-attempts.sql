CREATE TABLE `welcome_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`subject` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `welcome_attempts_subject_idx` ON `welcome_attempts` (`subject`,`created_at`);