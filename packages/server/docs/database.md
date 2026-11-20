# Database

This guide covers the global D1 database and each Durable Object's SQLite tables. See the [data guide](../../../docs/data.md) for the optional PlanetScale turn ledger.

| Import                                                        | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Kind      |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `packages/server/src/database/d1/auth.ts` (internal)          | `user` (Vex's account row, with `workos_user_id`), `workosSessions` (`tokenHash` primary key, `userId`, `workosSessionId`, the sealed WorkOS session, `accessExpiresAt`, `expiresAt`, and `challenge`/`redeemBy` while a desktop handoff ticket is pending), `workosRevocations` (provider ids that must never mint a credential, kept for one session lifetime), `welcomeAttempts` (`subject` and `created_at`, one row per welcome-page attempt, capped per address and per caller inside one window) (Drizzle)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | generated |
| `packages/server/src/database/d1/membership.ts` (internal)    | `userRoles`, `userLimits` (monthly turn cap, turned off), `usageMonths` (turns and tokens per user per UTC month) (Drizzle; role values and types come from `@vex/core/auth/roles`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | schema    |
| `packages/server/src/database/d1/templates.ts` (internal)     | `botTemplates` (Drizzle): templates published for everyone on the instance, one row per creator and bot; `BotTemplateRow`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | schema    |
| `@vex/server/database/user-hub`                               | `USER_HUB_MIGRATIONS` (`bots` with `avatar`, `starter_prompts`, `kind` (`vector` for the built-in setup bot; older rows still say `karta` and decode to `vector` in code), `background_model` and `background_mcp` (0: background turns get no MCP tools), and the sidebar roster columns `pinned`, `hidden`, `muted` (no notifications) and `section`, and `paused` (background work skipped), and `fallbacks` (JSON `EngineChoice[]`), and `runs_only` (1: only runs at `runner_id`, the cloud when NULL; 0: runs anywhere)), `engine_failures` (engines a turn failed on lately, skipped by every bot until `until`), `api_keys`, `bot_mcp_servers`, `bot_mcp_tools_off`, `model_lists` (`push_subs` was dropped with Web Push), `skills`, `bot_skills`, `rooms`, `room_members`, `inbox_threads` (the user's pin, snooze and done mark per bot and chat), `commitments`, `commitment_events`, `commitment_commands`, `notification_events`, `notification_deliveries`, `browser_sites` (sealed saved sign-ins, one per site), `bot_browser_sites` (which bots use each), `desk_cards`, `notification_settings`, `commitment_checks`, `skill_files`, `native_connectors` (Gmail and Google Calendar, which Vex implements itself), `mcp_grants` (their sign-ins: pending PKCE state, then sealed tokens), `chat_link_keys` (which bot's chat follows each pull request, issue or branch key; an index the BotAgents rewrite), `bot_legacy_orbs` (legacy faces' assigned orbs: bot id, `avatar` and the original `source` avatar), `jev_preview_usage` (retained legacy daily-preview counters; no longer read or written, replaced by UserHub's per-utility KV burst allowances), `projects` (a folder on one of the user's runners: `runner_id`, absolute `path`, `default_branch`, `setup_command`, `branch_prefix`, `bot_ids` (JSON: the project's team; `engine_ids` was folded into it and dropped), `pinned`, `archived`); `skills.version`, `skills.digest`), `CommitmentRow`, `CommitmentEventRow`, `CommitmentCommandRow`, `SkillRow`, `toSkill`, `ApiKeyRow`, `BrowserSiteRow`, `DeskCardRow`, `CommitmentCheckRow`, `RoomRow`, `ProjectRow`, `toProject`, `InboxThreadRow`, `toInboxThreadState`, `toBot(row, mcpServerIds, toolsOff, skillIds)` (incl. `runner_id`), `BotRow`, `EngineFailureRow` | schema    |
| `@vex/server/database/bot-agent`                              | `BOT_AGENT_MIGRATIONS` (`threads` (with `approval_mode`: written by nothing, kept because migrations are append-only, and `resume_engine`: the engine whose CLI session `resume_cursor` is; `project_id`, `environment`, `worktree_path`, `branch`: the chat's project, set before its first message; `runs_on`: where the chat runs when it says so itself, `cloud` or `runner:<id>`, NULL for the bot's place), `turns`, `events`, `messages`, `rules`, `cards`, `memory`, `routines`, `room_threads`, `screenshots`, `queued`, `usage_limits`, `routine_runs`, `thread_seen`, `webhooks` (with `preset` and `filters`), `webhook_deliveries`, `webhook_receipts` (delivery keys taken, 7 days), `chat_links` (the pull request or issue a chat follows, its health, Auto-fix CI), `chat_link_wakes`, `delegations` (tasks handed to other bots), `bot_requests` (requests from other bots), `secrets` (sealed values the user gave the bot, bound to one origin), `pins` (pinned messages across its chats, by message seq), `side_chats` (`/btw` forks: parent chat, fork point, what was brought back), `second_opinions` (the host side of a chat's second opinion; `messages.speaker` marks its posts)), row schemas (incl. `RoutineRow`, `WebhookRow`, `ChatLinkRow`, `WebhookDeliveryRow`, `DelegationRow`, `BotRequestRow`, `SecretRow`, `PinRow`, `SideChatRow`, `SecondOpinionRow`), `TURN_OUTCOMES`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | schema    |
| `@vex/server/database/room-agent`                             | `ROOM_AGENT_MIGRATIONS` (`messages` with `attachments` and `views`; the unused `pages` column stays for migration order, `client_ids`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | schema    |
| `@vex/server/lib/sqlite/migrations`                           | `applyMigrations(storage, migrations)` for a DO's `onStart`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | effectful |
| `packages/server/src/database/memory-revisions.ts` (internal) | `MEMORY_REVISIONS_DDL` (the `memory_revisions` table, migrated in both the BotAgent and the UserHub), `MemoryRevisionRow`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | schema    |

## D1

- `user.onboarding` stores first-run setup state so a person can resume it from another device.
  New accounts start pending. A missing value marks an older account. Apply the account-onboarding
  migration to core D1 before deploying an API build that reads the field.

- `platform_web_usage` stores admitted web provider requests. Exa uses microdollars per UTC month. TinyFish uses request counts per UTC day. Claims check both the account and platform allowance in the same write. Account removal keeps past provider spend in the platform total.

- `runner_device_pairs` holds 10-minute runner approvals. It stores hashes of the device code and browser code, a keyed caller hash for the start limit, the machine name, and the account and sealed grant after approval. A new start prunes expired rows.

- `packages/server/src/database/d1/auth.ts` is hand-written Drizzle now that AuthKit owns credentials: change it with the schema.
- After changing any D1 table, run `bunx drizzle-kit generate --name <what-changed>` here. It writes `migrations/NNNN_<name>.sql`.
- Apply locally with `bun run db:migrate:local` from `apps/api`. For an existing remote database, follow the [WorkOS cutover steps](../../../docs/workos.md#moving-existing-accounts) to preserve rollback.

### Production capacity and recovery

The API and site workers check their D1 databases daily. The API also checks configured web quota
shards. The checks read size from a no-scan query through the existing D1 binding.
Worker logs record `d1.capacity.healthy` or `d1.capacity.warning`; the scheduled event fails at 75%
or when its binding or size is unavailable. These events can feed alerting. The jobs have no database
management credentials. The API cron also prunes expired WorkOS credentials and revocations past
their retention window in bounded batches.

From the repo root, run `bun --no-env-file apps/api/scripts/d1-capacity.ts` with Wrangler signed into the production Cloudflare account. The check reads metadata for `vex-core` and `vex-waitlist`. It exits nonzero if it cannot verify either size or if a database reaches 75% of its 10 GB paid-plan limit. Use the same command in a scheduled job with D1 read access.

At the threshold, identify the tables driving growth. Split a growing data family before the database is full. Keep global identity and entitlement lookups and shared quota transactions together. For data partitioned by account, persist each account's database assignment. Before accepting writes on a new database, apply its migrations, bind it to the worker, and verify reads and writes with an isolated test account. Route new accounts to that database. Migrate existing accounts only when reclaiming space is necessary, and verify the copy before cutting over their routes. This capacity check does not provision databases or change routing.

Verify a restore with an approved export and an isolated database. Confirm the schema and record counts, then exercise the relevant account or waitlist flow against the copy. Treat exports as sensitive and remove them after verification. D1 Time Travel restores the original database in place, so capture a current bookmark and get approval before using it in production. See [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [Time Travel and backups](https://developers.cloudflare.com/d1/reference/time-travel/).

### D1 scale-out design

Each workload needs one authoritative route for a given record. Keep global identity and its unique
WorkOS and email lookups together. Partition high-growth data by an immutable key that matches its
write transaction. Add capacity before the source fills so a failed rollout leaves time to recover.

| Workload             | Route and invariant                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in and identity | Use the identity directory to resolve unique external IDs and live sessions. Keep revocation authoritative at that lookup.                                    |
| Account usage        | Assign an account to one database. Keep its turn ledger, admission limits and paid-term records in the same write transaction. Move those records as a group. |
| Closed turn usage    | Archive whole UTC months in verified history databases. Keep the current and prior months in core for turns, tokens and refunds.                              |
| Waitlist             | Route normalized emails by a stable hash range. Keep one write owner per range so a retry finds the original signup.                                          |
| Published templates  | Keep global lookup metadata small. Move bulky content to R2 if its measured growth warrants it.                                                               |
| Hosted web quotas    | Assign a whole UTC month to one database, including its shared cap. Preserve past month assignments.                                                          |

Run database creation, schema setup and Worker binding changes in an operator or CI job. Keep its
management credentials out of the public workers. Give each preparation attempt a stable name.
For each new database, verify its account, schema and a read/write probe before binding it. Wait for
the new binding to be available on every serving Worker version before arming a cutover. A
scheduled capacity check can request preparation. The prepared database is eligible only after
these checks pass.

To move existing data, fence writes for that account or range briefly, then copy and verify the
complete write set. Change its route once using a compare-and-set against the old route generation.
Resume writes only at the destination. A retry must use the same route or get a retryable failure.
Keep the source copy for recovery. Before the destination accepts writes, rollback can reopen the
source. After that point, recovery must use the destination or copy its newer changes back before
opening the old route. Keep old bindings and routing rules in compatible rollback builds.

Test with real separate bindings and concurrent requests across the boundary. Check that stale
deployments fail closed, one account cannot route into another account’s records, an interrupted
copy can resume, deletion and revocation reach the authoritative owner, and counters are charged at
most once. Scheduled monitoring, closed-month usage archiving, live account moves, waitlist
bucket migration, and guarded web quota cutover use separate native D1 bindings.

### Live account usage

Core remains the directory for Vex users, roles, WorkOS credentials, revocations, and Whop
invitation provenance. A live account usage shard owns limit and paid-term decisions together
with turn and token counters. Run `bun --no-env-file apps/api/scripts/d1-shard-prepare.ts account`
to plan the next shard. Apply core migrations, prepare the account schema, add the native
bindings, and deploy `ACCOUNT_USAGE_SHARDS` as the ordered comma-separated binding names.
Verify that every serving API version can resolve all assigned shards before enabling moves.

Add the `*/15 * * * *` account transfer and `*/5 * * * *` adjustment retry cron triggers
when enabling moves. With history bindings configured, add `23 * * * *` to archive closed
usage from one live shard per run. The transfer job selects up to eight accounts when core reaches
75%. It reserves an existing account with usage and moves its limits, linked grant, and usage
in one cutover. While the copy is in progress, the source rejects mutations. The scheduler
verifies the staged copy before it disables stale core policy. The destination opens after that
step. Core publishes the route and retires the frozen counters in one transaction.

Keep both endpoints configured if a run stops. Rerun the scheduled job to finish the recorded
transfer. Before the source seals, a mismatch leaves its rows in place. After sealing, the
verified destination is the recovery copy. Freeze movement before restoring either database,
and verify route, grant, counters, and sessions together. A rollback build must keep all
active bindings and use the same route resolver.

Token updates and refunds wait in a durable outbox when a transfer holds their owner. A retry
uses the original transfer ID, and an applied refund receipt prevents counting it twice.
WorkOS user deletion clears credentials and records a durable block in core even during a move.
Core credential expiry and revocation continue independently of turn authority. A blocked
account's already-recorded adjustments can still settle without granting it access.

### Scheduled shard preparation

The `Prepare D1 shards` workflow is opt-in. Its manual run defaults to a read-only plan. Enable
scheduled preparation in the `d1-shard-preparation` GitHub environment with
`D1_SHARD_PREPARATION_ENABLED=true`, its Cloudflare account ID, and a D1 provisioning token.
The job prepares account, history, waitlist, and web quota shards every six hours when their
capacity checks require it. It uses stable names and emits the next native binding and variable
in the run summary. Binding and deployment still follow the controlled rollout. The web quota
job prepares a locked shard and leaves activation to the separate UTC cutover procedure.

### Closed turn usage history

The API crons move at most 30,000 rows from closed UTC months per run. They keep the current
and previous months at their live authority. The core archive job skips accounts being moved
to a usage shard. The shard job uses per-account month fences and keeps the same archive subject
that core assigned before transfer.
Apply the core schema migrations first. Then initialize each dedicated history database with
`packages/server/usage-archive/migrations` and add its native D1 binding to the API. Set
`USAGE_HISTORY_SHARDS` to the comma-separated binding names in order of use. Each name starts
with `USAGE_HISTORY_D1_`. Without this setting the API skips the archive job.

Run `bun --no-env-file apps/api/scripts/d1-shard-prepare.ts history` to plan the first or next
archive. With approval, run with `--apply` to create it, initialize its schema, and print the
binding and updated configuration. The command can resume against the same database name.
It does not deploy or bind a database.

The job selects the first database below 75% for each new batch. Core records the pending range
and archive identity before copying and blocks stale writes to the closed month. The job copies
and verifies the batch before deleting its source rows. When it reaches 75% on one archive, later
batches can use another. A retry finishes the pending batch at its original destination.
Keep the month-to-archive catalog and databases for recovery. If a destination already holds
different counters, compare and repair them while the original rows are still in core.

History stores random subjects. Core keeps the account-to-subject link, and the assigned live
shard stores the same link. For full erasure, revoke access and stop active account work. Finish
any in-progress transfer, then pause transfer, adjustment, and archive jobs and wait for their
invocations to end. On the assigned live shard, check `usage_archive_pending.user_ids` for the
account. If a pending batch includes it, resume the archive job until the batch completes.
Pause the job again, wait for it to finish, and recheck pending batches before deleting the
route. Keep the route and source rows for any unresolved batch.

Record the route and the subject. Delete the subject's rows from every
history shard. On the assigned live shard, remove the account's counters, fences, limits, linked
grant, adjustment receipts, and subject link before removing its owner row. In a core D1
transaction, remove the account's pending adjustments, receipts, route, and linked grant before
deleting the user and its dependent rows. Verify all databases before resuming jobs. Point-in-time
recovery snapshots follow Cloudflare's Time Travel window. Deleting completed source batches
frees pages for reuse.

### Waitlist buckets

Apply the site schema migrations early, while the source has room for the bucket index to grow
during backfill. Run `bun --no-env-file apps/api/scripts/d1-shard-prepare.ts waitlist`
to plan a shard. With approval, use `--apply` to prepare it and add its binding and
`WAITLIST_SHARDS` setting to the site Worker. Deploy the routing code and bindings before a
bucket moves. Add `*/15 * * * *` to the site cron list when enabling moves. Keep the daily
capacity check and assigned bindings on every serving build, including rollbacks.
Allow room for future signups in every assigned bucket. Adding capacity places new buckets.
Moving an already-assigned bucket requires a separate migration.

Signups use the first byte of the SHA-256 hash of the normalized email. The site cron backfills
existing rows when shards are configured. At 75% on the source, it assigns a bucket to a
prepared database with room and freezes source writes to that bucket. The site accepts new
signups at the destination while a copy is in progress. An existing signup can still be
deduplicated at the source. A retry copies the same bucket to its original shard and deletes
only rows that match the verified copy.

For deletion or recovery, remove the 15-minute cron and deploy. Keep the daily report and all
routes and bindings. Allow 30 minutes for the schedule change to propagate and any invocation
already running to finish. Delete from the source and the assigned shard before restoring the
migration cron. For exports, read across the source and assigned shards and deduplicate by
email. Live signups can occur between exports, so separate exports do not form one snapshot.
See Cloudflare's [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
and [scheduled Worker duration limits](https://developers.cloudflare.com/workers/platform/limits/).

### Web provider quota rollover

Run `bun --no-env-file apps/api/scripts/d1-web-rollover.ts` to plan. At 60% capacity on the active quota database, the plan selects a fresh database for the next UTC month with at least two days of rollout time. With approval, run the same command with `--apply` to provision it and verify the existing quota schema. Rerunning the command in the same planning window reuses the database with the same name. The command prints the native D1 binding and the updated `PLATFORM_WEB_USAGE_SHARDS` value. Add both to Wrangler, verify the binding and deploy before activation. The command does not deploy.

The activation schedule is an ordered, comma-separated list of UTC months. Keep it append-only. Each UTC month has one database for daily TinyFish debits and monthly Exa debits, including the shared spending limits. Core owns the periods before the first activation. A missing active binding stops hosted web requests, so a second database cannot grant the same allowance again. After activation, keep the same schedule and binding in rollback builds.

The prepare command locks writes to the destination. Deploy its binding and future UTC month, then
run `--arm` before the boundary. It verifies the schedule and both database IDs on every serving
Worker version, installs the source fence, and checks for already-recorded debits in the new period.
The command opens the destination after those checks pass. Both databases reject out-of-range
writes and changes to existing row periods. After arming, keep the month fixed and retain its
route in rollback builds. A stale worker may fail a request after the boundary, while the source
fence prevents a duplicate allowance.

If arming is interrupted after fencing the source, rerun `--arm` with the same schedule, including
after the boundary. It resolves the source from the instant before the configured cutover and
keeps the destination locked if it finds source debits from the new period.

This procedure moves future web provider quota writes. Existing rows remain in their original database.

## Durable Objects

- Each DO's schema is an append-only list of DDL strings. A migration's version is its position in the list, recorded in `schema_migrations`. Change a schema by appending an entry.
- Columns are `snake_case`, and row schemas mirror them exactly. Map rows to camelCase protocol types at the edge (for example `EventRow` to `EventRecord`).
- `events.payload` holds a JSON `LogEvent`. `messages` is a projection rebuilt from `events`.
- BotAgent `threads.last_at` holds the latest event time. The database trigger keeps it current when an event is inserted, including during Worker rollback.
- Index `messages_streaming (turn_id) WHERE status = 'streaming'` covers the message lookup on each reply batch.
- `messages.attachments` (BotAgent and RoomAgent) and `queued.attachments` hold JSON `AttachmentRef[]` (`@vex/core/attachments/schema`) for user messages with files; the bytes live in R2.
- RoomAgent `messages.views` stores the JSON `HtmlView[]` (`@vex/core/attachments/html-view-schema`) for bot replies inline. The 512 KiB limit applies to the UTF-8 markup of each view.
- UserHub `commitments` holds each commitment's current JSON `Commitment` snapshot plus real `bot_id`, `status`, `waiting_on` and `updated_at` columns (indexes `commitment_by_status (status, updated_at)` and `commitment_by_bot (bot_id, status, updated_at)`). `commitment_events` holds snapshot history: actor, action, changed fields (`changes`, JSON string[]), the snapshot, and a unique `command_key` (index `commitment_history (commitment_id, seq)`); the newest 100 per commitment are kept. `commitment_commands` (`command_key` primary key, `commitment_id`, `snapshot`, `created_at`) keeps each bot tool call's result and is never trimmed, so replays stay recognised after history drops the event (backfilled from `commitment_events` on migration). Snapshot, history and command writes share a transaction. No foreign key to bots: removing a bot must not erase obligations.
- UserHub `standing_permissions` holds each plain-English rule with its structured matcher: `tool_pattern` and `target_globs`, a JSON array of every target the words name (NULL when the rule names none). `target_glob` is the pre-list single-target column, still written as the first target and read when `target_globs` is NULL, so a row saved before the list existed keeps guarding its one target.
- UserHub `notification_events` records the stable logical event ID, the notice JSON and its shape `version`, the enqueue decision, and expiry (index `notification_created (created_at)` for pruning). `notification_deliveries` records status (`pending`, `sending`, `sent`, `gone`, `failed`, `suppressed`, `expired`, `invalid`), attempts and next eligibility per endpoint (index `notification_due (status, next_at)`).
- Design context: [Runtime and ownership](../../../docs/architecture.md#runtime-and-ownership).
