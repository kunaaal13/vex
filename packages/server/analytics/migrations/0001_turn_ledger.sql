-- The turn ledger: one row per finished turn, written by a bot's event log and read by the
-- instance activity report. It lives in PlanetScale, not D1, because no single D1 query can reach
-- turns that are sharded across every bot's Durable Object.
--
-- Derived data: D1's `usage_months` stays authoritative for caps and the People page.

CREATE TABLE turn_ledger (
  bot_id integer NOT NULL,
  turn_id integer NOT NULL,
  user_id text NOT NULL,
  thread_id integer NOT NULL,
  -- Epoch milliseconds on the bot's clock: the report groups days in UTC from this.
  settled_at bigint NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  PRIMARY KEY (bot_id, turn_id)
);
--> statement-breakpoint

-- The report's scan: a half-open window of days, grouped by day and person.
CREATE INDEX turn_ledger_settled ON turn_ledger (settled_at);
--> statement-breakpoint

-- One person's activity and the People page's per-person window.
CREATE INDEX turn_ledger_user_settled ON turn_ledger (user_id, settled_at);
