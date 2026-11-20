CREATE TABLE `github_automation_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`pull_number` integer NOT NULL,
	`head_sha` text NOT NULL,
	`base_sha` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`summary` text,
	`result` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`check_id` integer,
	`check_started_at` integer,
	`review_started_at` integer,
	`lease_id` text,
	`lease_until` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `github_project_connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_automation_runs_head_idx` ON `github_automation_runs` (`connection_id`,`pull_number`,`head_sha`);--> statement-breakpoint
CREATE INDEX `github_automation_runs_history_idx` ON `github_automation_runs` (`connection_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `github_automation_runs_queue_idx` ON `github_automation_runs` (`status`,`lease_until`);--> statement-breakpoint
CREATE TABLE `github_project_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_id` integer NOT NULL,
	`installation_id` integer NOT NULL,
	`repository_id` integer NOT NULL,
	`owner` text NOT NULL,
	`name` text NOT NULL,
	`default_branch` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_project_connections_repository_id_unique` ON `github_project_connections` (`repository_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `github_project_connections_project_idx` ON `github_project_connections` (`user_id`,`project_id`);--> statement-breakpoint
CREATE INDEX `github_project_connections_installation_idx` ON `github_project_connections` (`installation_id`);--> statement-breakpoint
CREATE TABLE `github_project_states` (
	`hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_id` integer NOT NULL,
	`repository` text NOT NULL,
	`session_hash` text NOT NULL,
	`verifier` text,
	`installation_id` integer,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `github_project_states_expiry_idx` ON `github_project_states` (`expires_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `github_project_states_project_idx` ON `github_project_states` (`user_id`,`project_id`);--> statement-breakpoint
CREATE TABLE `github_workflow_runs` (
	`connection_id` text NOT NULL,
	`run_id` integer NOT NULL,
	`attempt` integer NOT NULL,
	`name` text NOT NULL,
	`head_sha` text NOT NULL,
	`status` text NOT NULL,
	`conclusion` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `github_project_connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_workflow_runs_remote_idx` ON `github_workflow_runs` (`connection_id`,`run_id`);--> statement-breakpoint
CREATE INDEX `github_workflow_runs_history_idx` ON `github_workflow_runs` (`connection_id`,`updated_at`);