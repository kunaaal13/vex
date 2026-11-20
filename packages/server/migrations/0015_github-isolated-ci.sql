CREATE TABLE `github_ci_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`runner_id` text NOT NULL,
	`pull_number` integer NOT NULL,
	`head_sha` text NOT NULL,
	`base_sha` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`lease_id` text,
	`lease_until` integer,
	`exit_code` integer,
	`output` text,
	`truncated` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`publish_lease` text,
	`publish_until` integer,
	`publish_intent` integer,
	`published_at` integer,
	FOREIGN KEY (`connection_id`) REFERENCES `github_project_connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_ci_jobs_head_idx` ON `github_ci_jobs` (`connection_id`,`pull_number`,`head_sha`);--> statement-breakpoint
CREATE INDEX `github_ci_jobs_runner_idx` ON `github_ci_jobs` (`runner_id`,`status`,`lease_until`);--> statement-breakpoint
CREATE INDEX `github_ci_jobs_publisher_idx` ON `github_ci_jobs` (`status`,`published_at`,`publish_until`);--> statement-breakpoint
CREATE INDEX `github_ci_jobs_history_idx` ON `github_ci_jobs` (`connection_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `github_project_connections` ADD `ci_runner_id` text;