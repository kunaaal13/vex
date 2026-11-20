CREATE TABLE IF NOT EXISTS account_usage_identity (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  id TEXT NOT NULL UNIQUE
);
--> statement-breakpoint
INSERT INTO account_usage_identity (singleton, id) VALUES (1, lower(hex(randomblob(16))))
ON CONFLICT (singleton) DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS account_usage_owners (
  user_id TEXT PRIMARY KEY NOT NULL,
  transfer_id TEXT NOT NULL UNIQUE,
  phase TEXT NOT NULL CHECK (phase IN ('loading', 'staged', 'active')),
  requires_grant INTEGER NOT NULL CHECK (requires_grant IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS user_limits (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES account_usage_owners (user_id) ON DELETE RESTRICT,
  turns_per_month INTEGER,
  disabled INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS usage_months (
  user_id TEXT NOT NULL REFERENCES account_usage_owners (user_id) ON DELETE RESTRICT,
  month TEXT NOT NULL,
  turns INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, month)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS whop_buyers (
  email TEXT PRIMARY KEY NOT NULL,
  member_id TEXT NOT NULL,
  invitation_id TEXT UNIQUE,
  user_id TEXT NOT NULL UNIQUE REFERENCES account_usage_owners (user_id) ON DELETE RESTRICT,
  paid_until INTEGER NOT NULL,
  checked_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS account_usage_adjustments_applied (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES account_usage_owners (user_id) ON DELETE RESTRICT,
  acknowledged_at INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS account_usage_adjustments_ack ON account_usage_adjustments_applied (acknowledged_at);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS account_usage_adjustment_owned BEFORE INSERT ON account_usage_adjustments_applied
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = NEW.user_id AND phase = 'active'
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS user_limits_account_owner_insert BEFORE INSERT ON user_limits
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = NEW.user_id AND phase IN ('loading', 'active')
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS user_limits_account_owner_update BEFORE UPDATE ON user_limits
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = OLD.user_id AND phase IN ('loading', 'active')
) OR NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = NEW.user_id AND phase IN ('loading', 'active')
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS user_limits_account_owner_delete BEFORE DELETE ON user_limits
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = OLD.user_id AND phase IN ('loading', 'active')
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS usage_months_account_owner_insert BEFORE INSERT ON usage_months
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = NEW.user_id AND phase IN ('loading', 'active')
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS usage_months_account_owner_update BEFORE UPDATE ON usage_months
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = OLD.user_id AND phase IN ('loading', 'active')
) OR NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = NEW.user_id AND phase IN ('loading', 'active')
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS usage_months_account_owner_delete BEFORE DELETE ON usage_months
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = OLD.user_id AND phase IN ('loading', 'active')
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS whop_buyers_account_owner_insert BEFORE INSERT ON whop_buyers
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = NEW.user_id AND phase IN ('loading', 'active')
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS whop_buyers_account_owner_update BEFORE UPDATE ON whop_buyers
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = OLD.user_id AND phase IN ('loading', 'active')
) OR NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = NEW.user_id AND phase IN ('loading', 'active')
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS whop_buyers_account_owner_delete BEFORE DELETE ON whop_buyers
WHEN NOT EXISTS (
  SELECT 1 FROM account_usage_owners WHERE user_id = OLD.user_id AND phase IN ('loading', 'active')
)
BEGIN
  SELECT RAISE(ABORT, 'Account usage shard does not own this account');
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS usage_archive_subjects (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES account_usage_owners (user_id) ON DELETE RESTRICT,
  subject TEXT NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS archived_usage_months (
  user_id TEXT NOT NULL REFERENCES account_usage_owners (user_id) ON DELETE RESTRICT,
  month TEXT NOT NULL,
  PRIMARY KEY (user_id, month)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS usage_archive_catalog (
  month TEXT NOT NULL,
  archive_id TEXT NOT NULL,
  PRIMARY KEY (month, archive_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS usage_archive_pending (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  id TEXT NOT NULL,
  month TEXT NOT NULL,
  archive_id TEXT NOT NULL,
  last_user_id TEXT NOT NULL,
  user_ids TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS usage_months_by_month ON usage_months (month, user_id);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS usage_months_archive_insert BEFORE INSERT ON usage_months
WHEN EXISTS (SELECT 1 FROM archived_usage_months WHERE user_id = NEW.user_id AND month = NEW.month)
BEGIN
  SELECT RAISE(ABORT, 'Usage month is archived');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS usage_months_archive_update BEFORE UPDATE ON usage_months
WHEN EXISTS (SELECT 1 FROM archived_usage_months WHERE (user_id = OLD.user_id AND month = OLD.month)
  OR (user_id = NEW.user_id AND month = NEW.month))
BEGIN
  SELECT RAISE(ABORT, 'Usage month is archived');
END;
