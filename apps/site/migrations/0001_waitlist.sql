-- Waitlist emails for early access.
CREATE TABLE IF NOT EXISTS waitlist (
  email TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
