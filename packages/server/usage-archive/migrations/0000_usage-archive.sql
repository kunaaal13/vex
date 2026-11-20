CREATE TABLE IF NOT EXISTS usage_archive_identity (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  id TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO usage_archive_identity (singleton, id) VALUES (1, lower(hex(randomblob(16))))
ON CONFLICT (singleton) DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS usage_history (
  month TEXT NOT NULL,
  subject TEXT NOT NULL,
  turns INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  PRIMARY KEY (month, subject)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS usage_history_by_subject ON usage_history (subject);
