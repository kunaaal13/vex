CREATE TABLE `whop_buyers` (
	`email` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`invitation_id` text,
	`user_id` text,
	`paid_until` integer NOT NULL,
	`checked_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `whop_buyers_invitation_id_unique` ON `whop_buyers` (`invitation_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `whop_buyers_user_id_unique` ON `whop_buyers` (`user_id`);