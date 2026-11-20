CREATE TABLE `account_usage_routes` (
	`user_id` text PRIMARY KEY NOT NULL,
	`binding` text NOT NULL,
	`shard_id` text NOT NULL,
	`transfer_id` text NOT NULL,
	`phase` text NOT NULL,
	`blocked_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict
);

--> statement-breakpoint
CREATE INDEX account_usage_routes_pending ON account_usage_routes (user_id)
WHERE phase != 'active';
--> statement-breakpoint
CREATE TRIGGER usage_archive_skip_account_transfer BEFORE INSERT ON usage_archive_pending
WHEN EXISTS (
  SELECT 1 FROM usage_months AS usage JOIN account_usage_routes AS route USING (user_id)
  WHERE usage.month = NEW.month AND usage.user_id <= NEW.last_user_id
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage transfer overlaps the archive batch');
END;
--> statement-breakpoint
CREATE TRIGGER workos_account_transfer_insert BEFORE INSERT ON workos_sessions
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id = NEW.user_id AND phase != 'active'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage transfer is in progress');
END;
--> statement-breakpoint
CREATE TRIGGER workos_account_transfer_update BEFORE UPDATE ON workos_sessions
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (OLD.user_id, NEW.user_id) AND phase != 'active'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage transfer is in progress');
END;
--> statement-breakpoint
CREATE TRIGGER user_limits_account_route_insert BEFORE INSERT ON user_limits
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (NEW.user_id) AND phase != 'sealing'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage write owner moved');
END;
--> statement-breakpoint
CREATE TRIGGER user_limits_account_route_update BEFORE UPDATE ON user_limits
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (OLD.user_id, NEW.user_id) AND phase != 'sealing'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage write owner moved');
END;
--> statement-breakpoint
CREATE TRIGGER user_limits_account_route_delete BEFORE DELETE ON user_limits
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (OLD.user_id) AND phase != 'sealing'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage write owner moved');
END;
--> statement-breakpoint
CREATE TRIGGER usage_months_account_route_insert BEFORE INSERT ON usage_months
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (NEW.user_id) AND phase != 'sealing'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage write owner moved');
END;
--> statement-breakpoint
CREATE TRIGGER usage_months_account_route_update BEFORE UPDATE ON usage_months
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (OLD.user_id, NEW.user_id) AND phase != 'sealing'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage write owner moved');
END;
--> statement-breakpoint
CREATE TRIGGER usage_months_account_route_delete BEFORE DELETE ON usage_months
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (OLD.user_id) AND phase != 'sealing'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage write owner moved');
END;
--> statement-breakpoint
CREATE TRIGGER whop_buyers_account_route_insert BEFORE INSERT ON whop_buyers
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (NEW.user_id) AND phase != 'sealing'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage write owner moved');
END;
--> statement-breakpoint
CREATE TRIGGER whop_buyers_account_route_update BEFORE UPDATE ON whop_buyers
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (OLD.user_id, NEW.user_id) AND phase != 'sealing'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage write owner moved');
END;
--> statement-breakpoint
CREATE TRIGGER whop_buyers_account_route_delete BEFORE DELETE ON whop_buyers
WHEN EXISTS (
  SELECT 1 FROM account_usage_routes WHERE user_id IN (OLD.user_id) AND phase != 'sealing'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage write owner moved');
END;
