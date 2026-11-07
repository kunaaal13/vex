# @kriyabot/database

Every table Kriyabot stores: the global D1 database, and each Durable Object's own SQLite.

| Import                                  | Contents                                                                                                                                                                                                                                                                                                                                                                      | Kind      |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/database/d1/auth`            | Better Auth tables `user`, `session`, `account`, `verification` (Drizzle)                                                                                                                                                                                                                                                                                                     | generated |
| `@kriyabot/database/d1/membership`      | `invites`, `userRoles`, `userLimits` (monthly turn cap, turned off), `usageMonths` (turns and tokens per user per UTC month) (Drizzle), `ROLES`, `Role`                                                                                                                                                                                                                       | schema    |
| `@kriyabot/database/d1/templates`       | `botTemplates` (Drizzle): templates published for everyone on the instance, one row per creator and bot; `BotTemplateRow`                                                                                                                                                                                                                                                     | schema    |
| `@kriyabot/database/user-hub`           | `USER_HUB_MIGRATIONS` (`bots` with `avatar`, `starter_prompts` and `kind` (`karta` for the built-in setup bot), `api_keys`, `bot_mcp_servers`, `bot_mcp_tools_off`, `model_lists`, `push_subs`, `skills`, `bot_skills`, `rooms`, `room_members`), `SkillRow`, `toSkill`, `ApiKeyRow`, `RoomRow`, `toBot(row, mcpServerIds, toolsOff, skillIds)` (incl. `runner_id`), `BotRow` | schema    |
| `@kriyabot/database/bot-agent`          | `BOT_AGENT_MIGRATIONS` (`threads`, `turns`, `events`, `messages`, `rules`, `cards`, `memory`, `routines`, `room_threads`, `screenshots`, `queued`, `usage_limits`, `routine_runs`, `thread_seen`), row schemas (incl. `RoutineRow`), `TURN_OUTCOMES`                                                                                                                          | schema    |
| `@kriyabot/database/room-agent`         | `ROOM_AGENT_MIGRATIONS` (`messages` with `attachments` and `pages`, `client_ids`)                                                                                                                                                                                                                                                                                             | schema    |
| `@kriyabot/database/durable-migrations` | `applyMigrations(storage, migrations)` for a DO's `onStart`                                                                                                                                                                                                                                                                                                                   | effectful |

## D1

- `src/d1/auth.ts` is generated; regenerate it after changing Better Auth plugins or fields:
  `bunx auth generate --config <auth config> --adapter drizzle --dialect sqlite --output src/d1/auth.ts --yes`
- After changing any D1 table, run `bun run migrations:generate --name <what-changed>` here. It writes `migrations/NNNN_<name>.sql`.
- Apply from `apps/web`: `bun run db:migrate:local`, then `bun run db:migrate:remote` on deploy.

## Durable Objects

- Each DO's schema is an append-only list of DDL strings. A migration's version is its position in the list, recorded in `schema_migrations`. Change a schema by appending an entry.
- Columns are `snake_case`, and row schemas mirror them exactly. Map rows to camelCase protocol types at the edge (for example `EventRow` to `EventRecord`).
- `events.payload` holds a JSON `LogEvent`. `messages` is a projection rebuilt from `events`.
- `messages.attachments` (BotAgent and RoomAgent) and `queued.attachments` hold JSON `AttachmentRef[]` (`@kriyabot/protocol/attachments`) for user messages with files; the bytes live in R2.
- RoomAgent `messages.pages` holds JSON `PageRef[]` (`@kriyabot/protocol/pages`) for bot replies that published pages; the HTML lives in R2.
- Design context: `docs/architecture.md` §2, §3.
