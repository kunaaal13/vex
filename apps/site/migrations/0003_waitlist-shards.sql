ALTER TABLE waitlist ADD COLUMN bucket INTEGER CHECK (bucket BETWEEN 0 AND 255);
--> statement-breakpoint
CREATE INDEX waitlist_by_bucket ON waitlist (bucket, email) WHERE bucket IS NOT NULL;
--> statement-breakpoint
CREATE TABLE waitlist_routes (
  bucket INTEGER PRIMARY KEY CHECK (bucket BETWEEN 0 AND 255),
  binding TEXT NOT NULL,
  shard_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('moving', 'active'))
);
--> statement-breakpoint
CREATE TRIGGER waitlist_fence_insert BEFORE INSERT ON waitlist
WHEN EXISTS (
  SELECT 1 FROM waitlist_routes WHERE bucket = NEW.bucket OR NEW.bucket IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'Waitlist bucket has moved');
END;
--> statement-breakpoint
CREATE TRIGGER waitlist_fence_update BEFORE UPDATE ON waitlist
WHEN EXISTS (
  SELECT 1 FROM waitlist_routes WHERE bucket IN (OLD.bucket, NEW.bucket) OR NEW.bucket IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'Waitlist bucket has moved');
END;
