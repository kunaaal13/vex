-- SQLite can reuse a bot ID after deletion, and the replacement bot starts its turn IDs at 1.
-- The start time identifies the turn within that recycled ID. Zero preserves the existing rows
-- written before the ledger captured start times.
ALTER TABLE turn_ledger ADD COLUMN started_at bigint NOT NULL DEFAULT 0;
--> statement-breakpoint

ALTER TABLE turn_ledger DROP CONSTRAINT turn_ledger_pkey;
--> statement-breakpoint

ALTER TABLE turn_ledger ADD PRIMARY KEY (user_id, bot_id, turn_id, started_at);
