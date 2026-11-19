-- The ledger's key was the bot and the turn. Neither is unique across accounts: `bots.id` is a
-- primary key inside each person's own UserHub and `turns.id` likewise per bot, so two accounts'
-- first turns are both (1, 1). Two such turns collided into one row, the first account's `user_id`
-- froze on it, and `ON CONFLICT DO UPDATE` never repaired it: the second person's tokens were added
-- to the first person's day. The account is part of the key, so a turn can only ever add to its own.

ALTER TABLE turn_ledger DROP CONSTRAINT turn_ledger_pkey;
--> statement-breakpoint

ALTER TABLE turn_ledger ADD PRIMARY KEY (user_id, bot_id, turn_id);
