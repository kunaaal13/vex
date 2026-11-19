CREATE TABLE `platform_web_usage` (
	`pool` text NOT NULL,
	`period` text NOT NULL,
	`user_id` text NOT NULL,
	`units` integer NOT NULL,
	PRIMARY KEY(`pool`, `period`, `user_id`)
);
