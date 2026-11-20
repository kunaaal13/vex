CREATE TABLE `archived_usage_months` (
	`month` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `usage_archive_catalog` (
	`month` text NOT NULL,
	`archive_id` text NOT NULL,
	PRIMARY KEY(`month`, `archive_id`)
);
--> statement-breakpoint
CREATE TABLE `usage_archive_pending` (
	`singleton` integer PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`month` text NOT NULL,
	`archive_id` text NOT NULL,
	`last_user_id` text NOT NULL,
	CONSTRAINT "usage_archive_pending_singleton" CHECK("usage_archive_pending"."singleton" = 1)
);
--> statement-breakpoint
CREATE TABLE `usage_archive_subjects` (
	`user_id` text PRIMARY KEY NOT NULL,
	`subject` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `usage_archive_subjects_subject_unique` ON `usage_archive_subjects` (`subject`);
--> statement-breakpoint
CREATE INDEX `usage_months_by_month` ON `usage_months` (`month`,`user_id`);
--> statement-breakpoint
CREATE TRIGGER usage_months_archive_insert BEFORE INSERT ON usage_months
WHEN EXISTS (SELECT 1 FROM archived_usage_months WHERE month = NEW.month)
BEGIN
  SELECT RAISE(ABORT, 'Usage month is archived');
END;
--> statement-breakpoint
CREATE TRIGGER usage_months_archive_update BEFORE UPDATE ON usage_months
WHEN EXISTS (SELECT 1 FROM archived_usage_months WHERE month IN (OLD.month, NEW.month))
BEGIN
  SELECT RAISE(ABORT, 'Usage month is archived');
END;
