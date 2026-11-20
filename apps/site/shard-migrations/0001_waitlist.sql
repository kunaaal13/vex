CREATE TABLE IF NOT EXISTS waitlist_identity (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  id TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO waitlist_identity (singleton, id) VALUES (1, lower(hex(randomblob(16))))
ON CONFLICT (singleton) DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS waitlist (
  email TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL,
  ip_address TEXT,
  bucket INTEGER NOT NULL CHECK (bucket BETWEEN 0 AND 255)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS waitlist_by_bucket ON waitlist (bucket, email);
