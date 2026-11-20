-- One row per UTC day and person, kept equal to `turn_ledger` grouped the same way, so the
-- activity report reads whole days from here and scans the ledger only for the window's two
-- partial edge days.
--
-- A trigger keeps it, not the Worker's insert: the rollup row is written by the same statement and
-- transaction as the ledger row, an insert that `ON CONFLICT DO NOTHING` skips fires no trigger,
-- so a retried snapshot adds nothing, and turns written by a Worker deployed before or after this
-- migration are counted alike.
--
-- Deleting ledger rows leaves the rollup alone, so old turns can be pruned without losing history.

CREATE TABLE turn_ledger_day (
  day date NOT NULL,
  user_id text NOT NULL,
  turns bigint NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, user_id)
);
--> statement-breakpoint

-- Hold off ledger inserts until the backfill commits: every row is then counted exactly once,
-- either by the backfill below or by the trigger after it.
LOCK TABLE turn_ledger IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint

-- Runs as its owner, so the Worker's role needs no write grant on the rollup, only SELECT to read it.
CREATE FUNCTION turn_ledger_day_add() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO turn_ledger_day AS rollup (day, user_id, turns, input_tokens, output_tokens)
  VALUES (
    DATE '1970-01-01' + (NEW.settled_at / 86400000)::integer,
    NEW.user_id,
    1,
    NEW.input_tokens,
    NEW.output_tokens
  )
  ON CONFLICT (day, user_id) DO UPDATE SET
    turns = rollup.turns + 1,
    input_tokens = rollup.input_tokens + EXCLUDED.input_tokens,
    output_tokens = rollup.output_tokens + EXCLUDED.output_tokens;

  RETURN NULL;
END
$$;
--> statement-breakpoint

CREATE TRIGGER turn_ledger_day_rollup
  AFTER INSERT ON turn_ledger
  FOR EACH ROW EXECUTE FUNCTION turn_ledger_day_add();
--> statement-breakpoint

INSERT INTO turn_ledger_day (day, user_id, turns, input_tokens, output_tokens)
SELECT
    DATE '1970-01-01' + (settled_at / 86400000)::integer,
    user_id,
    count(*),
    coalesce(sum(input_tokens), 0),
    coalesce(sum(output_tokens), 0)
  FROM turn_ledger
  GROUP BY 1, 2;
