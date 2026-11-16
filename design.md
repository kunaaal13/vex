# Vex design

This is the design spec for the whole repository. It records the product model, the system shape, the rules the code follows, and the interface a person sees. Read the reader's map first, then jump to the area you need. `docs/architecture.md` stays the source for runtime contracts and storage paths; this document explains why those contracts look the way they do.

## Reader's map

This section is an index. It says who uses this document, what each part answers, and where to find exact detail. It does not repeat the design. Read it once, then go to your question's part.

### Who reads this document and why

Four groups open this spec, each with a different job.

A new engineer builds a mental model first: which process holds state, where a request enters, which package owns a behavior. The early sections answer that; companion files give the schema.

A reviewer or an agent tests intent: whether a change fits the agreed shape, trust boundaries, and interface rules. They work from the principles, topology, trust, and security sections, then verify against code.

A product or design reader uses the middle and later sections for how a screen should look, how a state should behave, and what motion, accessibility, and brand rules apply. These describe the intended experience, not the storage.

A maintainer reads the whole document, then the decision record, asking where a new capability belongs and what it displaces.

### What each part answers

Product model and Design principles state what Vex is and the rules that guide choices. System topology, Domain model and vocabulary, and Data model and the event log define the parts and the shared structure. Trust boundaries and identity, API surface and protocols, Turn lifecycle, and Engines and credentials trace a request to a reply. Tools, MCP, and browser, and Runner, worktrees, and local execution describe how work leaves a bot. The desktop and UI sections describe the surface a person sees. Security, Performance, and Compatibility state constraints that apply everywhere. Testing and Deployment say how the design is checked and shipped. Decisions and deferred work record the reasoning and open items; Extending Vex shows where new code goes.

### How this document relates to the other sources

Three companions hold the exact detail this spec does not own.

`docs/architecture.md` is the source of truth for shape, schema, engine interfaces, and flows. Its header says it tracks the target design and moves with the code; this spec points there for tables and signatures. Read it before changing a Durable Object, a table, a route, a runner message, a trigger, an auth step, or a storage path. On an implementation fact, the code and that file win, and the design text is corrected in the same change.

`packages/<domain>/README.md` is the per-package contract: its subpath exports and what each contains. `packages/database/README.md` holds the D1 and Durable Object schema index; `packages/protocol/src/` holds the shared types that cross the wire. This spec names the owning domain, the README gives the exact import. Adding, removing, or renaming an export means updating that README in the same change.

`docs/cross-cuttings.md` is the live ledger of small deferred follow-ups, grouped by area. Decisions and deferred work records the reasoning and larger direction. Check the ledger before touching an area it names, and delete an entry in the change that completes it.

### Navigation

| Question                                    | Start here                                                                               | Companion                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| What is Vex, and what rules guide it?       | Product model, Design principles                                                         | `AGENTS.md`, `docs/architecture.md`                        |
| Where does state live?                      | System topology, Data model and the event log                                            | `docs/architecture.md` §1–3, `packages/database/README.md` |
| How do identity and a turn work?            | Trust boundaries and identity, Turn lifecycle, Engines and credentials                   | `docs/architecture.md` §4, §5                              |
| What can a client call?                     | API surface and protocols                                                                | `apps/api/server/api`, `packages/protocol/src/`            |
| How do tools and local execution work?      | Tools, MCP, and browser, Runner, worktrees, and local execution                          | `packages/tools/`, `packages/mcp/`, `packages/runner/`     |
| How should the desktop app look and behave? | Desktop shell architecture, UI design system, Screen inventory, Accessibility            | `apps/desktop/src/renderer`                                |
| How do we keep it safe, fast, compatible?   | Security and privacy design, Performance and reliability, Compatibility and version skew | `docs/architecture.md`                                     |
| How do we test, ship, extend it?            | Testing and evidence, Deployment and operations, Extending Vex                           | `bun run check`, `apps/desktop/`                           |

## Product model

Vex is a personal team of AI bots. The desktop app (`apps/desktop`, Electron; React UI served at `app://vex`, with a built-in local runner) and one Cloudflare Worker (`apps/api`) present one account holding a roster of bots. Each bot has a name, role, face, model, rules, routines, memory and tools. The account owner invites people into `user_roles` (`owner`, `admin`, `member`); D1 (`kriyabot-core`) holds identity and per-user monthly turn caps. The unit of value is the bot, not a single assistant: Vector (`bots.kind = 'vector'`, `VECTOR_ROLE`, one per user, created by `UserHub.ensureVector`) is the built-in setup bot that builds the rest by conversation.

Who uses it. One person per account, running bots against their own work. A bot runs on an API model (Workers AI by default, or a brought key through AI Gateway) or on the user's own Codex or Claude Code subscription, driven as an unmodified vendor CLI (see Engines and credentials).

Main jobs:

- **Bots**: created from scratch (`/bots/new`), from the gallery (`/bots/gallery`, `BotTemplate`, `BUILTIN_TEMPLATES`), or by asking Vector. Settings edit role, engine, fallbacks, tools, skills, memory, routines and webhooks.
- **Chats**: a bot has many (`threads`). Sending appends events to its log and reduces them into messages, cards and tool calls. Branch, side chat (`/btw`), second opinion, attachments, file diffs and approval cards all live here.
- **Rooms**: a room (`rooms`, `room_members`) is one log shared with several bots; each member answers in turn in its own "Room · <name>" chat.
- **Inbox**: `/inbox` triages everything: Needs you (approval cards, Desk cards, usage limits, paused routines), Working, New replies, Failed and Commitments. Per-chat pin, snooze and done (`inbox_threads`) filter those views.
- **Routines**: scheduled, watch, check-in and webhook triggers (`routines`, `@vex/routines`) become background turns with idempotency keys. `/routines` is the cross-bot overview.
- **Projects**: a folder on one of the user's runners (`projects`), often a git repo, with an explicit team of CLI bots. A chat binds to a project or a worktree and runs there.
- **Connections**: Settings → MCP/Connectors: a curated directory, custom servers, native connectors (`kriya://gmail`, `kriya://google-calendar`), API keys and a pairing for the local runner. The UserHub is the only MCP client.

How the pieces fit, from a user's view:

```
Vector (setup) ──creates──► bots ──chat in──► threads
      │                      │                 │
      └─ installs ─► skills, routines, connectors
bots ──work in──► project (folder + worktree) ──on──► runner / Sandbox
   │                    │
   └─ events ─► Inbox ◄─┴─ approvals, Desk cards, replies, commitments
```

Messages, cards and usage are projections of each bot's event log. State ownership is detailed in Domain model and vocabulary.

What it deliberately does not do. Vex is not one general assistant and not a social network. Engine accounts are single-user. It writes no ChatGPT OAuth client: the CLI owns its credentials. It stores no HTML and runs bot views only in a sandboxed frame, never in its own origin. It never runs a skill's scripts itself, though a CLI may under its own permissions. It keeps no second event log for commitments and no durable truth in the sandbox. Email triggers, cloud projects and a bot screenshotting its own view are not built. Work that changes a system or spends money waits on an approval card: rules can `allow`, `ask` or `block`, and background turns treat `ask` as `block`.

## Design principles

Nine rules that settle recurring choices in this repo. Each gives the rule and points at code that already follows it.

**Schemas are the source of truth.** Define a table once, in a Drizzle row schema or an append-only migration list, then transform rows into rows. Do not keep a second hand-maintained shape that can drift. Example: a Durable Object's schema is an append-only list of DDL strings applied by `applyMigrations(storage, migrations)` in `@vex/database/durable-migrations`; a migration's version is its position in that list. Columns stay `snake_case` and row schemas mirror them exactly. `@vex/chat/rows` maps an `EventRow` to the camelCase `EventRecord` at the edge, not in storage.

**Append events; derive projections.** Never edit history in place. Append a record, then fold it into a projection that can be rebuilt from scratch. Example: `reduce(messages, record)` in `packages/chat/src/messages.ts` folds one `EventRecord` into `ChatMessage[]`, with the stated contract that replaying a thread's events from seq 1 rebuilds its messages exactly. The `events.client_id` unique index makes a resent send append at most once. Cards, plans and tool calls use the same fold.

**Pure logic apart from effects.** Inside a package, a pure file imports nothing that does I/O. It takes plain values, returns plain values, and is safe to run in the browser and in tests. Example: `packages/chat/README.md` labels each export pure or effectful: `messages`, `context` and `rows` are pure and browser-safe, while `@vex/chat/event-store` is the piece that touches DO SQLite. `buildContext` takes the bot, history and an explicit `now`, and returns a `TurnInput` or null; nothing reaches for a clock or a network on its own.

**Narrow boundaries, one owner.** Each piece of state has one owner, and a callable checks its argument before it wakes that owner's storage. Example: `@vex/auth/access` exposes `parseAgentPath(pathname)` and `ownsInstance(userId, target)` as two pure functions; the agent route calls them before opening a bot agent, so a foreign or deleted id answers 404 instead of waking an empty agent that writes storage. Package boundaries are just as thin: one subpath export per file, so callers import only what they need.

**Fail closed on the unknown.** When a hint, flag or annotation is missing, treat the action as unsafe and let the user decide. Trust is granted explicitly, never inferred from silence. Example: `effectOf` in `packages/tools/src/mcp-catalog.ts` returns `"read"` for an MCP tool only when an explicit `readOnlyHint` says so, or when `guessesReadOnly(toolName, serverName)` finds a read verb and no change word. Otherwise it returns `"write"` (line 162). No hint means no trust. The same instinct shows in `approval_mode` defaulting to `ask` and in `default-src 'none'` on the view frame.

**Keep decisions reversible.** Prefer a choice you can undo with an event or a row insert, not a migration or a rewrite of callers. Example: a change of engine is logged, not imposed. `switchNote` in `@vex/chat/engine-fallback` builds "Switched to Codex · Claude Code hit its limit"; `reduceEngineSwitches` folds that into the timeline, and the projection closes the earlier reply the same way a tool call does. History, cards and usage survive the switch unchanged, so the decision can swing back next turn.

**No invented abstractions.** Reuse the protocol or surface that already exists. When a capability is unused, refuse it rather than build a second path around it. Example: bot HTML views do not get a private wire format. `VIEW_METHODS` in `packages/protocol/src/html-view.ts` names MCP Apps methods such as `ui/notifications/sandbox-resource-ready`, so the view frame and future MCP Apps share one bridge.

**Plain copy.** User-facing strings name what happened and what to do next, in the user's words. No error codes, internal states or nouns the user has never seen. Example: `approveLabel(preview)` in `@vex/chat/call-preview` answers "Send email", "Run command" or "Apply edit", and falls back to "Allow once" only when there is no better verb. `BOT_PAUSED_NOTE` in `@vex/protocol/hub-socket` is just "The bot was paused." Both tell the user the action, not the implementation.

**Accessible by default.** Labels, focus and keyboard paths ship with the component; they are not a later pass. Example: in `apps/desktop/src/renderer/entities/timeline/ui/deny-note.tsx`, the deny-reason field carries `aria-label="Why you are denying this"`, takes focus on mount and cancels on Escape through `cancelOnEscape`. Icon-only state in the bot roster carries `aria-label` too: "Paused", "Notifications muted", "Pinned". A screen-reader user and a keyboard user get the same controls as a mouse user.

## System topology

Vex runs in two places: one Electron app on the user's machine and one Cloudflare Worker. The app bundles the UI plus a local runner. The Worker owns all durable state in Durable Objects (DOs), with D1, R2 and KV as direct bindings. Subscription CLIs run over ACP from either the per-user sandbox container or the local runner; they hold no Vex state.

```
User machine                                Cloudflare · Worker `kriyabot` (server/entry.ts)
├─ Electron main (apps/desktop)              entry routes: /api · /agents · /gw/mcp · /hooks
│  ├─ window + app:// protocol + token        · /runner · /mcp · OAuth · server pages
│  ├─ renderer (app://vex, sandboxed) ──IPC / preload contextBridge (window.kriyabotDesktop)──► main
│  └─ local runner (@vex/runner; also CLI apps/runner)
│      ├─ pair:  HTTPS POST /runner/pair (one-time code)
│      ├─ socket: WSS /runner/connect (Bearer userId.runnerId.secret) ──► Worker ──► RunnerHub DO (hibernatable WS)
│      ├─ adapters (codex-acp, claude-agent-acp) ◄──stdio: ACP newline JSON-RPC──► Codex / Claude Code CLIs
│      └─ tools: HTTPS ${BETTER_AUTH_URL}/gw/mcp (turn token, Streamable HTTP) ──► Worker ──DO RPC──► BotAgent / UserHub
│
├─ renderer ──► Worker
│   ├─ reads/commands: HTTPS /api, /api/v1/* (app://vex handler ──► main-process session injects Bearer) ──► Hono API
│   └─ realtime: WSS /agents/{user-hub|bot-agent|room-agent}/<id> (session-signed handshake) ──► DOs
│
├─ system browser ──HTTPS /api/auth/*, /oauth/*, /sign-in, /desktop/*──► Worker;   vex:// deep links back
└─ MCP clients ──HTTPS /mcp (OAuth token)──► Worker;   webhook senders ──HTTPS /hooks/<user>/<bot>/<hook>/<secret>──► Worker

Worker internals
├─ Hono API (/api, /api/v1/*) ──DO RPC──► DOs;   Better Auth ──► D1
├─ Durable Objects (SQLite-backed, one per id)
│   ├─ UserHub (id = userId)          roster, sealed keys/CLI logins, MCP client, outbox, projects
│   ├─ BotAgent (id = userId:botId)   event log, projections, API turns, browser tools
│   ├─ RoomAgent (id = userId:roomId) room log
│   ├─ RunnerHub (id = userId)        paired runners + their live sockets
│   └─ Sandbox (id = userId) ──container.exec, stdio ACP──► container: CLI adapters + CLIs in /workspace
├─ DO ──DO RPC──► DO (BotAgent ──► UserHub / another BotAgent)
├─ bindings: D1 `kriyabot-core` · R2 `kriyabot-blobs` (u/<userId>/…) · KV `OAUTH_KV` (OAuth grants, sign-in tickets)
├─ AI Gateway ──HTTPS──► Workers AI · Anthropic · OpenAI · OpenRouter
├─ Browser Rendering (BROWSER) ──CDP──► bot tabs (screencast frames ride the /agents socket)
└─ outbox drain ──Web Push (HTTPS)──► browser endpoints;   `notification` frame ──WSS──► app
```

Edge notes. Two transports reach the renderer: HTTPS through the app's protocol handler for cacheable Hono reads and commands, and dedicated WSS agent sockets for event replay, broadcasts and commands. Both authenticate with the Better Auth session (cookie for same-origin pages; Bearer token injected by the desktop main process, which also signs socket handshakes). The runner's socket, by contrast, carries its own `userId.runnerId.secret`. Every CLI path, sandbox or runner, funnels built-in and MCP tool calls through the one `/gw/mcp` gateway; in the sandbox the ACP client lives in the Worker, on the runner it lives beside the child processes. "Browser" appears twice: the system browser for sign-in, OAuth and Live View handoff, and Browser Rendering for each bot's own tabs. Push delivery uses the UserHub outbox and Web Push, not the agent sockets.

## Domain model and vocabulary

Vex is data-oriented: schemas are the source of truth. Every noun has one owner. D1 (`kriyabot-core`) owns identity, roles, limits and usage; the `UserHub` (id `userId`) owns the bot roster, sealed keys, MCP connections, skills, projects, rooms, Desk cards and commitments; each `BotAgent` (id `userId:botId`) owns one bot's event log and projections, threads, rules, routines, memory and secrets; each `RoomAgent` (id `userId:roomId`) owns one room's log; R2 (`kriyabot-blobs`) owns file bytes under `u/<userId>/…`.

**User.** A D1 Better Auth `user` row keyed by `userId`. `user_roles.role` is `owner`/`admin`/`member`; `user_limits` and `usage_months` (`user_id`, `month` = UTC `YYYY-MM`) hold caps and turns. Wire view `Person` has `id`, `email`, `role`, `turnsPerMonth`, `disabled`. The hub's id _is_ the `userId`.

**Bot.** A `UserHub.bots` row keyed by integer `id` (`BotId`, positive). Wire shape `Bot` carries `id`, `name`, `role`, `avatar`, `engineId`, `model`, `runnerId`, `runsOnly`, `fallbacks`, `backgroundModel`, `kind`. `kind` is `bot` or the fixed `vector` setup bot (old `karta` wire values normalize to `vector`). A bot's durable identity is the pair `userId:botId`, its BotAgent id.

**Chat (thread).** A `BotAgent.threads` row keyed by `id` (`ThreadId`, positive, per bot). `ThreadSummary` exposes `id`, `title` (from the first message until renamed), `approvalMode`, `side` (`{ parentId, forkedSeq }` for a `/btw` fork), `project`, `runner`, `link`. Other columns: `resume_cursor`, `runs_on`. A chat belongs to one bot; a _turn_ is a `turns` row (`id`, `thread_id`, `started_at`, `ended_at`, `outcome`). Side chats live in `side_chats` (`thread_id`, `parent_thread_id`, `forked_seq`).

**Event.** The append-only `events` table is the source of truth: `seq` (`Seq`), `thread_id`, `turn_id`, `type`, `client_id`, `payload`. `client_id` is the client-minted idempotency key (`ClientId`); a unique index makes a repeat a no-op. `EventRecord` is `{ seq, threadId, turnId, at, event, clipped? }`; `LogEvent` unions `user_msg`, `answer`, `note`, `engine_switch` plus engine events like `text`, `tool_start`, `tool_end`, `done`, `error`. Messages, cards and usage are projections of this log, rebuilt by `reduce`.

**Message.** A `ChatMessage` (`@vex/chat/messages`) is a projection row in `BotAgent.messages`: `threadId`, `turnId`, `role` (`user`|`assistant`), `text`, `status` (`streaming`|`done`|`error`), `firstSeq`, `lastSeq`. Its identity everywhere is `firstSeq`, the seq of the event that opened it. `messageChangeFor` yields `open`/`append`/`close`/`none`; `reduce(messages, record)` folds events back into bubbles exactly.

**Card.** An approval card is a `cards` row (`id`, `thread_id`, `turn_id`, `action`, `detail`, `state` in `open|allowed|denied|expired`), opened by an `approval` event (`cardId`, `action`, `detail`, `preview?`). It is settled by an `answer` event: `CardDecision` is `allow|deny|always|turn|expired`, with `reason` (denial) and `reply` (`ask_user`). The browser's `InboxCard` is `{ id, action, detail, choices?, preview? }`. A _Desk card_ is separate: a UserHub `desk_cards` row from `desk_post`.

**Room.** A UserHub `rooms` row (`id` = `RoomId`, `name`, `created_at`) plus `room_members` (`room_id`, `bot_id`, `position` = speaking order); wire `Room` is `{ id, name, botIds, createdAt }`. The shared log is a `RoomAgent.messages` table; `RoomMessage` is `{ id, botId (null = user), name, text, attachments, views }`. Each member answers in its own BotAgent "Room · <name>" chat (`room_threads`), so a room owns the log but not the replies.

**Project.** A UserHub `projects` row: `id` (`ProjectId`), `name`, `runner_id`, absolute `path` (`ProjectPath`), `default_branch`, `branch_prefix` (default `vex/`), `bot_ids` (JSON team), `pinned`, `archived`, unique on `(runner_id, path)`. A chat binds to a place via `ChatProject` `{ projectId, environment in checkout|worktree, worktreePath, branch }`, stored on `threads.project_id` / `environment` / `worktree_path` / `branch`. A bot is who, a project is where, a chat is one bot in one place.

**Engine.** Engines are code rows (`ENGINES` in `@vex/engines/catalog`), not per-user data. The `Engine` interface has `id` and `kind` (`api`|`cli`). API engines run through AI Gateway; CLI engines are `codex` and `claude-code` over ACP. Sealed keys live in `api_keys`; a bot names its engine in `bots.engine_id`/`model`, a `background_model` and ordered `fallbacks` (`EngineChoice[]`).

**Tool and rule.** A `ToolDef` is a derived per-turn row: `name`, `effect`, `actionClass` (the rule key), `origin` (`builtin` or `mcp` with `serverId`/`toolName`). Tool rows are never stored; the durable facts are `bot_mcp_servers` and `bot_mcp_tools_off`. A `rules` row is `action_class` (primary key), `mode` (`allow`|`ask`|`block`), `updated_at`, resolved by `decide()`. A chat's `threads.approval_mode` (`ask`|`edits`|`full`) overrides only calls that would ask.

**Routine and trigger.** A `routines` row: `id`, `name`, `prompt`, `schedule` (`RoutineSchedule`), `timezone`, `paused`, `thread_id`, `next_at`; each run is a `routine_runs` row with a `RoutineOutcome`. A _trigger_ is not a row but any producer of a turn, each with an idempotency key: routine alarms (`routine:<id>:<due>`), webhooks (`/hooks/<userId>/<botId>/<hookId>/<secret>`, key `hook:<id>:<delivery>`), chat links (`link:<thread>:<delivery>`) and bot-to-bot messages (`botreq:<id>`).

**Skill.** A UserHub `skills` row: `id`, unique `name`, `description`, `body`, `global`, `version`, `digest`; `skill_files` holds extra files, `bot_skills` grants skills to bots. Wire `Skill` adds `files: string[]` and `updatedAt`. A skill is a `SKILL.md`; `global` reaches all bots, otherwise only granted bots. Installs pin to a commit (`version`) and a file `digest`.

**Inbox item.** Not a row but a per-bot derivation (`inboxItems`) from that bot's tables: `InboxKind` is `card`, `limit`, `routine`, `working`, `unread`, `failed`. `InboxItem` is `{ kind, botId, threadId, threadTitle, text, at, card?, activity? }`, pushed to the hub (`setBotInbox`) and broadcast as `InboxEntry[]` (adds `pinned`). Per-chat state is UserHub `inbox_threads`, mirrored by `InboxThreadState`.

**Attachment.** An `AttachmentRef` is `{ id (uuid), name, mime, size }`. Bytes live in R2 at `u/<userId>/attachments/<id>`, served only to the owner by `/api/attachments/<id>`. A `user_msg` stores refs, never bytes; `messages.attachments` and `queued.attachments` keep them as JSON.

**Avatar.** A bot's face is `BotLook`, stored as JSON in `bots.avatar` (or an old preset name parsed by `parseBotLook`). It unions `LegacyBotLook` and `OrbLook` (`{ kind: 'orb', preset, finish, detail? }`). Identity is the preset plus `detail`; `pickOrb`/`orbIsTaken` keep patterns unique across bots, and `vector` reserves a fixed stock orb (`VECTOR_ORB`).

## Data model and the event log

Storage is split by ownership (docs/architecture.md §1). D1 `kriyabot-core` holds identity and accounting, never bot data: the generated Better Auth tables `user`, `session`, `account`, `verification` (`@vex/database/d1/auth`), plus `invites`, `user_roles`, `user_limits`, `usage_months` (`@vex/database/d1/membership`, with `ROLES` / `Role`) and `bot_templates` (`@vex/database/d1/templates`, `BotTemplateRow`). `usage_months` is keyed `(user_id, month)` with month as UTC `YYYY-MM`, and records turns plus input and output tokens. D1 changes go through `bun run migrations:generate --name <what-changed>` in `packages/database`, which writes `migrations/NNNN_<name>.sql`, applied with `bun run db:migrate:local` and then `bun run db:migrate:remote`. `src/d1/auth.ts` is regenerated with `bunx auth generate`.

Each Durable Object owns its own SQLite. Schemas are append-only DDL arrays: `USER_HUB_MIGRATIONS`, `BOT_AGENT_MIGRATIONS`, `ROOM_AGENT_MIGRATIONS`, applied by `applyMigrations(storage, migrations)` (`@vex/database/durable-migrations`) from `onStart`; a migration's version is its position in the list, recorded in `schema_migrations`. Columns are `snake_case`, zod row schemas mirror them exactly (`EventRow`, `MessageRow`, `CardRow`, `TurnRow`), and mapping to camelCase protocol types happens at the edge (`toEventRecord`, `toBot`, `toProject`). Old entries are never edited; a change appends a new one.

### The BotAgent log

`events (seq INTEGER PRIMARY KEY, thread_id, turn_id, at, type, client_id, payload)` is append-only, with one `seq` per bot. `payload` holds the JSON `LogEvent`. Indexes are `events_thread_seq (thread_id, seq)`, `events_thread_turn (thread_id, turn_id)` for chat windows and history pages, and the unique partial `events_client_id (client_id) WHERE client_id IS NOT NULL` for send idempotency. A `turns` row (`id`, `thread_id`, `started_at`, `ended_at`, `outcome` in `TURN_OUTCOMES` = `done`, `error`, `interrupted`) has `ended_at IS NULL` while busy; `openTurnOf` and `hasOpenTurn` find it, `startTurn` / `endTurn` open and close it, and at most one turn is open per thread. `interruptOpenTurns` runs from `onStart`: each turn left open by a restart gets an `error` event and ends `interrupted`, so no chat stays stuck busy.

`type` is one of `user_msg`, `answer`, `note`, `engine_switch`, or a logged engine event: `text`, `reasoning`, `tool_start`, `subagent`, `tool_end`, `approval`, `question`, `usage`, `plan`, `context`, `changes`, `done`, `error`. The CLI `commands` event is never logged.

**Dedup by client id.** Only `user_msg` events carry `client_id`; `appendEvent` stores `entry.event.clientId` for those and null otherwise. `turnOfClientId(storage, clientId)` returns the turn a client id already opened, so a retried send is a no-op, and the unique index makes a duplicate write impossible. `clientIdOfTurn` reads it back. `branchThread` copies turns into a new chat minus card events (`UNBRANCHED_EVENTS` = `approval`, `answer`, `question`) and gives copied user messages fresh ids `branch:<threadId>:<seq>`, because client ids are globally unique.

### Projections

`appendEvent` inserts the event and folds it into `messages` and `cards` inside one `storage.transactionSync`, so a projection row never exists without its event. `messages` (`id`, `thread_id`, `turn_id`, `role`, `text`, `status` in `streaming` / `done` / `error`, `first_seq`, `last_seq`, `attachments`, `speaker`) is driven by the single rule `messageChangeFor`: `user_msg` opens a done bubble (carrying JSON `AttachmentRef[]` and `MessageSpeaker`) and closes any streaming reply; `text` appends to the open bubble or opens an assistant one; `tool_start`, `engine_switch` and `done` close it as `done`; `error` closes it with the failure appended, or opens an error bubble. `firstSeq` is the bubble's identity on server and client. `applyToTable` applies those changes in SQL while `applyMessageChange` applies the same shape in memory. `cards` (`id`, `thread_id`, `turn_id`, `action`, `detail`, `state` in `open` / `allowed` / `denied` / `expired`, `opened_seq`, `closed_seq`) is driven by `cardChangeFor`; `openCards`, `cardById` and `allowStreak` (allowed cards since the last denied one; expired cards do not break the streak) read it. Usage gauges ride on `usage` (`inputTokens`, `outputTokens`, `costMicros`, `contextTokens`) and `context` events; durable monthly counters live in D1 `usage_months`.

`reduce(messages, record)` in `@vex/chat/messages` folds events from seq 1 to rebuild `messages` exactly; `openMessageIn` finds the streaming bubble for a turn, and untouched messages keep their identity so their rows skip renders.

### Replay rules and snapshots

There is no separate snapshot message: the log plus its projections are the replay source. `eventsAfter(storage, threadId, fromSeq)` feeds `subscribe`, where the client sends its last `seq` and runs the same `reduce`; the reply's `cursor` is the newest raw seq covered. `lastSeqOf` returns 0 for an empty log. Long chats open with whole turns via `threadWindow(storage, threadId, { messages, beforeTurn })` and `threadWindowAfter`: about `WINDOW_MESSAGES` (200) bubbles, reaching back to any turn with an open card. "Load earlier" walks older turns with `history({ beforeTurn })`. `threadMessages` and `threadMessageTrail` (page size `TRAIL_PAGE_SIZE` = 500) serve the projection directly.

`compactRecords` in `@vex/chat/replay` shrinks the browser replay without changing its result: a run of `text` deltas becomes one record at the run's first seq, reasoning before the last clear (`text` or `user_msg`) is dropped, only the newest context/usage gauge stays, and each turn's plans fold into its first. `forBrowser` clips tool inputs and outputs over `TOOL_PREVIEW_CHARS` (600), marks them `clipped`, and strips `changes` patches while keeping file lists and counts; the full body (capped at 20k) loads on chip open through `toolCall({ threadId, turnId, callId })`, and the stored log is unchanged. Folding the compacted records gives the same bubbles, cards, chips, plans and timings; replaying a turn reproduces it exactly, and swapping engines never changes the projections.

Code checkpoints ride on `changes` events (`CheckpointRef` in `turnRef`); `changesAt(storage, seq)` reads one and `revertRefFrom(storage, threadId, fromTurnId)` finds the newest kept before-capture. Invariants: events are append-only and ordered; client ids are unique; one open turn per thread; event plus projections commit atomically; big payloads stay in R2 and events hold refs; and every derived view is reproducible from the log.

## Trust boundaries and identity

Vex's backend is one Cloudflare Worker. Identity is established once per request, then narrowed at each boundary: a caller proves who they are with a Better Auth session, and each object is reached only if its name proves ownership by that user.

### Where identity comes from

`identify(request, env)` in `@vex/auth/session` is the single front door. It calls `getAuth(env).api.getSession` and returns `{ id, email, name }`, or `null`. Two credentials carry the session: a same-origin cookie (the server pages and their WebSocket upgrades) and `Authorization: Bearer <token>` from Better Auth's `bearer()` plugin (the desktop app, on every request and socket). `requireUser` turns a null identity into `401`, as does the Worker entry for agent requests. Trusted origins: `app://vex`, legacy `app://kriyabot`, optional dev tunnels. CORS and CSRF middleware on `/api` allow only the app's own origins, so a cross-site form post cannot ride a cookie. A null identity also means a disabled user, since `identify` rechecks the flag.

### Sign-in and owner proof

Sign-up is invite-only, decided by the pure `decideSignUp` (`@vex/auth/sign-up-policy`) in Better Auth's `user.create.before` hook. The first account at `OWNER_EMAIL` becomes `owner` only when `ownerAuthorized`: a Google-verified address, or the `OWNER_SETUP_CODE` supplied as the invite code (at least 32 characters, compared as SHA-256 digests in constant time, needed only for the initial password sign-up). Everyone else must present an `inviteCode`; the hook claims it atomically (`usedAt` set only where still null), and an invite locked to an email accepts no other address. The `user.create.after` hook writes the `user_roles` row (`owner` or `member`). Owners and admins mint codes via `createInvite`, which re-checks their role from D1.

Google is optional: it reaches the account already on that address (account linking; Google trusted, `requireLocalEmailVerified` false, since Vex never verifies email itself). A new Google address still needs an invite, so it is refused.

### The desktop handoff (verifier-bound, one-time)

Google must finish in the system browser so Better Auth's state cookie lives there. The app makes a random `nonce` and `verifier`, then opens `/desktop/google?handoff=<nonce>&challenge=<hash(verifier)>`; the page stores both in httpOnly, sameSite=Lax cookies scoped to `/desktop`. Better Auth's `oneTimeToken` plugin (hashed in storage, three-minute life) mints a token for the session. `/desktop/signed-in` stores `{ token, challenge }` in KV under a fresh random ticket and returns `vex://signed-in?ticket=…&handoff=…`, never the token. The app checks its nonce, then posts ticket plus verifier to `POST /api/desktop/handoff`; the server hashes the verifier and compares it to the stored challenge in constant time before returning the token. A wrong verifier gets the same `404` as an unknown ticket. The KV entry survives retries, but D1 consumes the token atomically, so only one session can be created. The nonce ties the browser result to the app; the verifier hash ties the ticket to that same app.

### Per-user Durable Object identity

Agent names carry ownership in the name itself: hubs are `<userId>`, bots and rooms are `<userId>:<id>`. `parseAgentPath` reads `/agents/<agent>/<instance>/…`; `ownsInstance` accepts a hub only when the instance equals the session userId, and a bot or room only when the parsed userId matches. A mismatch is `403`. That proves the name, not existence: `knownAgent` then asks the user's hub `hasBot`/`hasRoom` over DO RPC, returning `404` for a missing id so no empty DO wakes. API bot reads use the same check through `userBot`. The capnweb transport is refused outright; the hibernating transport authorizes each message.

### Disabled-account enforcement

`isDisabled(db, userId)` reads `user_limits.disabled`. `identify` refuses disabled users at every session boundary, and the flag is re-read independently at boundaries that use no session: `/gw/mcp` (during turn-token verification), runner pairing and attachment reads, webhooks, MCP OAuth callbacks, and the MCP tool API's props. Turning a user off also closes their hub, bot, room and runner sockets; inbound agent, runner and MCP messages recheck the flag. Work already running may finish.

### Boundary summary

| Boundary                   | Check                                                               | Failure          |
| -------------------------- | ------------------------------------------------------------------- | ---------------- |
| `/api/*`                   | `requireUser` → `identify` (cookie/bearer, not disabled); CORS/CSRF | 401              |
| `/agents/*`                | `identify`, `ownsInstance`, `knownAgent`                            | 401 / 403 / 404  |
| `/gw/mcp`                  | HMAC turn token + `isDisabled`                                      | 401              |
| `/hooks/*`                 | URL secret (constant time), optional HMAC, `isDisabled`             | 401 / 404        |
| `/runner/*`                | `userId.runnerId.secret` via `verifyRunner`                         | 401              |
| `/oauth/authorize`, `/mcp` | session consent; token props + `isDisabled`                         | redirect / 401   |
| Desktop handoff            | nonce cookie + verifier-hash compare                                | 404 (token null) |
| Sign-up                    | `decideSignUp`, atomic invite claim                                 | FORBIDDEN        |
| `/api/dev/sign-in`         | compile-time `__VEX_LOCAL_DEV__`                                    | 404              |

Each boundary trusts a different proof: sessions the cookie or bearer token, agent routing the userId plus the DO name, the gateway a short-lived HMAC turn token, webhooks and runners a URL or header secret, the handoff a verifier only the app holds. None trusts a client-supplied userId alone.

### Dev-only sign-in gate

`/api/dev/sign-in` boots a fresh local owner. It is registered before `requireUser` because nobody is signed in yet, and it is guarded by the build-time `__VEX_LOCAL_DEV__` flag; all Vite builds replace it with `false`, so a release returns `404` regardless of bindings, and the page button is compiled out too. `getDevAuth` uses a separate auth instance whose `localBootstrap` bypasses the owner setup code. Its fixed credentials are local-only; do not publicly expose the dev server.

## API surface and protocols

Vex crosses four boundaries, and each has one schema home. `@vex/protocol` (`packages/protocol/src/`, see its `README.md`) holds every zod schema and type; schemas only, no I/O. The four planes are the Hono REST reads, the three agent WebSockets (hub, bot, room), the runner WebSocket, and the Electron IPC bridge. Cacheable state moves over HTTP; live frames and commands move over sockets. Auth internals and turn execution are out of scope here.

### Hono REST reads

`apps/api/server/api/app.ts` mounts the `/api` app. `ApiType` (`types.ts`) is exported to clients as `hono/client`'s typed route map; the renderer builds `api = hc<ApiType>("/", …).api` in `shared/api/api-client.ts`, and `readJson` turns a 401 into a sign-in redirect and any other failure into the server's `error` message.

- `/api/auth/*` is delegated to Better Auth (not detailed here). Everything after `requireUser` needs a signed-in user.
- `/api/v1/*` (`reads.ts`) is the read surface that fills the query cache: `session`, `bots`, `rooms`, `projects`, `projects/:projectId/chats`, `inbox`, `desk`, `runners`, `plan-usage`, `skills`, `people`, `api-keys`, `browser-sites`, `templates`, `mcp-servers`, `mcp-directory`, `commitments`, `commitments/:id/checks`, `commitments/:id/history`, `runners/:runnerId/dirs`, `models`, `model-facts`, `notifications/settings`, `notifications/history`, `user-memory`, `routines`, and per-bot reads `bots/:botId/{routines,memory-files,webhooks,secrets,rules,template}`. Each is a thin `userHub(...)` or `userBot(...)` DO RPC (for example `listBots`, `listRooms`, `inbox`, `listRoutines`, `hasBot`, `listSecrets`); `GET /routines` fans out to every BotAgent with `Promise.allSettled`. The one write is `PUT /user-memory`, a revision-checked `writeUserMemory` returning `saved` or `conflict`.
- `/api/*` beside it (`files.ts`) holds `POST/GET /attachments`, `POST /transcribe`, `GET /site-favicon`, `POST /invites`, and `POST /cards/answer`. `POST /desktop/handoff` lives in `app.ts`.

### Agent socket RPC shapes

Sockets use the `agents` SDK (`useAgent`/`AgentClient`) at `/agents/{user-hub,bot-agent,room-agent}/<name>`, names account-scoped (`userId`, `userId:botId`, `userId:roomId`).

- **UserHub** — schema file `hub-socket.ts`. The renderer's `HubMethod` union (`hub-invalidation.ts`) names the callable commands: `createBot`, `updateBot`, `deleteBot`, `draftRole`, `previewBotAvatar`, `createRoom`/`updateRoom`/`deleteRoom`, project commands (`createProject`, `setProjectTeam`, `startProjectChat`), commitment commands, inbox commands (`updateInboxThread`, `restoreInboxThread`), key/MCP commands (`setApiKey`, `connectMcpServer`, `setBotServers`, `setBotTool`), skill commands, `setUserMemory`, `setPersonLimit`, runner pairing (`createRunnerPairing`, `deleteRunner`), engine-login commands, template commands and `setNotificationSettings`. Inputs are the named `*Input` schemas (`CreateBotInput`, `UpdateBotInput` with `expectedProfile`, `ConnectMcpServerInput`, `WriteUserMemoryInput`, …). Broadcasts include `InboxMessage`, `CommitmentsMessage`, `DeskMessage`, `NotificationMessage` and the coarse `setup-changed`. `HubProvider` maps each method to stale resources via the exhaustive `hubInvalidations`.
- **BotAgent** — `bot-socket.ts`. Callables: `send` (`SendInput`: text or attachments, `clientId`, `threadId`), `subscribe` (`SubscribeInput` → `ThreadReplay` of compacted `EventRecord`s plus resume `cursor`), `history`/`historyAfter`, `toolCall`, `answer` (`AnswerInput`, `decision` allow/deny/always/turn), `setRule`, thread commands (`renameThread`, `branchThread`, `openSideChat`, `setApprovalMode`, `archiveThread`), memory-file writes with `expectedRev`, and `nextPrompt`. Server frames are the `ServerMessage` discriminated union: `events`, `error`, `threads`, `screen`, `queue`, `limit`, `commands`, `pins`, `opinion`. `event-log.ts` defines `LogEvent` (`user_msg`, `answer`, `note`, `engine_switch` + logged engine events); `engine-event.ts` defines `EngineEvent` whose `type` doubles as the log type.
- **RoomAgent** — `rooms.ts`. State is `RoomState` (`messages`, `pinned`, `working`). Callables seen in `shared/api/room.ts`: `send` (`RoomSendInput`), `pinMessage`, `messageTrail`, `history`, `historyAfter`.

### Runner protocol

`runner.ts` defines two discriminated unions on one socket to `/runner/connect`. `FromRunner`: `hello` (name, engines, version, `protocol`, capabilities, live turns), `turn.event`/`permission.ask`/`turn.done`/`turn.failed` (each carrying a per-turn `seq`), and request replies (`models.result`, `files.restored`, `view.previewed`, `dirs.listed`, `worktree.removed`, `git.result`, `turn.steered`, `ping`). `ToRunner`: `turn.start` (`RunnerTurn`), `turn.cancel`, `turn.steer`, `permission.result`, `models.list`, `files.restore`, `view.preview`, `dirs.list`, `worktree.remove`, `git.run`, `welcome {resume, drop}`, `turn.ack`, `pong`. `RUNNER_PING`/`RUNNER_PONG` are exact-string app-level keepalives.

### Desktop IPC bridge

`desktop.ts` and `preload/preload.ts` expose `window.kriyabotDesktop` (`DesktopBridge`) via `contextBridge`. Calls use `ipcRenderer.invoke` on named `DESKTOP_CHANNELS` (`kriyabot:set-theme`, `kriyabot:runner-pair`, `kriyabot:find`, …): `setTheme`, `setBadge`, `setWindowBlur`, `notify`, `planUsage`, `pickFolder`, `onNavigate`, plus grouped `runner` (`status`, `pair`, `unpair`, `onStatus`), `update` (`ready`, `onReady`, `restart`) and `find` (`start`, `stop`, `onResult`). The main process re-validates every input; listeners forward only payloads, never the IPC event. The bridge supplies `apiOrigin` for the agents sockets; HTTP proxies through the page origin with the session.

### Validation at boundaries

Zod is the single gate. REST inputs use `validate(target, schema)` (`context.ts`, a `zValidator` wrapper → plain 400). Agent socket inputs and frames are parsed against their protocol schemas; malformed SDK frames cannot mutate cached data. Attachment uploads check declared vs. actual bytes and magic numbers; serves use opaque ids and a sandbox CSP. `userBot` guards bot reads with `hasBot` to avoid waking empty agents. Secrets are masked (`secrets.ts`: `SecretSummary`, never values).

### Version-skew rules

Compatibility rules live in Compatibility and version skew. The API-specific piece is `versionGate`, which reads `X-Kriyabot-Client: desktop/<semver>` (`client-version.ts`) and returns 426 below `MIN_DESKTOP_VERSION` (currently `0.1.0`) so an incompatible API change forces an update.

## Turn lifecycle

A turn is one bot reply: from a send or a background trigger to one `done` or `error` event and a closed `turns` row. `runTurn` (`apps/api/server/durable-objects/bot-agent/turns.ts`) is the orchestrator, called by `chatTurn` for a chat or `backgroundTurn` for routines, webhooks, rooms and bot-to-bot work. Turns live in `host.state.running`, registered before any `await`.

```mermaid
stateDiagram-v2
    [*] --> Queued: send while busy
    [*] --> Claimed: send (idle) / drainQueue / backgroundTurn
    Queued --> Claimed: drainQueue / steer / resumeQueue
    Claimed --> Refused: claimTurn or isDisabled
    Claimed --> Setup: claimTurn ok
    Setup --> Aborted: stop / disable (turn.stop.abort)
    Setup --> Dispatch: redactor + candidates ready
    Dispatch --> Streaming: runOn → runEngine / runCliTurn
    Streaming --> ToolCall: tool_start
    ToolCall --> Approval: decide = ask
    Approval --> ToolCall: answer allow / deny / turn
    ToolCall --> Streaming: tool_end
    Streaming --> AttemptEnd: done / error / held failure
    AttemptEnd --> Dispatch: fallBack picks next (engine_switch)
    AttemptEnd --> Completed: outcome set
    Aborted --> Completed: append done
    Refused --> Completed: append error
    Completed --> [*]: endTurn + drainQueue
```

**Queueing.** `send` opens a turn with `startUserTurn` when the thread is free, else writes a `queued` row; a repeated `clientId` is a no-op. `queueOf`/`listQueue` shows items and `paused`; `updateQueued` edits, `unqueue` drops. `drainQueue` does nothing while `pausedQueues` holds the thread or `openTurnOf` finds a busy turn, else deletes the first item and calls `host.runTurn`, which `finally` repeats. `backgroundTurn` skips the queue; `watchTurn` wraps watched turns, polling `isStuck`, stopping a quiet delegated turn then retrying once with `:retry` before `GAVE_UP_TEXT`.

**Claim and setup.** `claimTurn(DB, userId, Date.now())` blocks a disabled user or one past their monthly cap, throwing `refusalText` with no engine call. `turnBot` selects `background_model` for background turns and the requested engine/model for a guest, whose tools shrink to `guestTools`. The `ToolDef` list (built-ins, conditionals, `hub.toolsForBot` MCP rows, `message_bot` while `hops < BOT_HOPS_MAX`) becomes `TurnTools`: `stop` is an `AbortController`; `calls`, `declined`, `allowedThisTurn`, `gatewayCalls`, `lastActivity`, `preApproved`, `readOnly` track state. Gates: `isDisabled`, registration in `host.state.running`, `isDisabled` again, aborting on either; once registered, `disconnectAccount` can stop it.

**Redaction setup.** A per-turn `SecretRedactor` (see Security and privacy design) is stored at `host.state.redactions.set(turnId, { threadId, redactor, ids: new Map() })`. Each engine adds its own secret as reached: `runCliTurn` adds the minted `mintTurnToken` token and `credentialValues` for the CLI login; `runOn` adds the API key. `DESK_POST`, `COMMITMENT_REPORT` and commitment commands refuse JSON the redactor would change.

**Dispatch.** `engineCandidates(main, fallbacks)` builds the choices; only with more than one does `runTurn` read `hub.engineStatus()` for `readiness`/`failures`, then `nextEngine` picks the first ready choice and `logSwitch` emits `engine_switch` if the main was skipped. `runOn` runs each choice. For `protocol === "acp"` it re-checks abort/disable, then `runCliTurn`: resolve the folder, mint the gateway token, build `CliBridge` (events to `appendEngineEvent`, asks to `cliPermission`), hash the persona with `sha256`, read `resumeCursorOf` for that engine, build `transcriptForCli`, and dispatch via `RUNNER_HUB.runTurn` or `SANDBOX.runAcpTurn`. `send()` re-checks abort and `isDisabled` before and after its `await` and retries one `isRetryable` failure; results write `setResumeCursor` and `setPersonaHash`. API engines use `buildContext`, `loadAttachments`, `runEngine`, passing `turn.stop.signal`.

**Streaming events, tools and cards.** `for await` over `runEngine` appends each `EngineEvent` with `appendEngineEvent`: `text`, `reasoning`, `tool_start`, `subagent`, `tool_end`, `approval`, `question`, `usage`, `plan`, `context`, `changes`, `done`, `error`; CLI `commands` are never logged (`CliBridge` calls `saveCliCommands`). Appends fold into projections, so the reply streams live. `runTool` logs `tool_start`, refuses if `turn.stop.signal.aborted`, if `isRunaway`/`isCycling` fire on the call fingerprint, or if `turn.readOnly` forbids a non-read call. `decide(rulesOf(...), def, { background, approvalMode })` yields allow/ask/block; `ask` opens a card via `approve` unless `preApproved` or `allowedThisTurn` covers it, while `deny`/`turn` update `declined`/`allowedThisTurn`; `askUser`, handoff and `request_secret` replace the approval card. `dispatch` runs the tool (built-in, MCP via `hub.callMcpTool`, gateway via `gatewayRequest`); `finish` logs `tool_end` with `files`, `view`, `blocks`, `replies`, `skill`, `reaction`, `roleChange`, then redacts output. CLI permission asks use `cliPermission`.

**Stop, steer and disable.** `stop` adds the thread to `pausedQueues` and calls `stopThread`, which aborts the controller, expires open cards with `settleCard(..., "expired")`, then calls `Sandbox.stopTurn`/`RunnerHub.stopTurn`. `steer` first tries `steerIntoTurn`: on a live CLI turn with no attachments, `SANDBOX.steerTurn`/`RUNNER_HUB.steerTurn` (`TurnSteer`) injects the message and appends it to the log; else the item moves to the front and the turn stops. A denial reason is steered back after `DENIAL_STEER_DELAY_MS`; `resumeQueue` clears the pause. `BotAgent.fetch`/`webSocketMessage` re-check `isDisabled`; `disconnectAccount` closes sockets and calls `stopThread` per running thread. `Sandbox.runAcpTurn` registers `stops`/`steers` by `stopKey` before any await, throws if aborted before launch, and clears them in `finally`.

**Retry, fallback and completion.** `runOn` returns an `Attempt`: `{ kind: "ended", outcome }` or `{ kind: "failed", raw, settle }`, holding an engine `error` until fallback. `fallBack` refuses on abort or `isEdgeBlocked`; else `fallbackReason` classifies (limit, credits, sign-in, provider), `cooldownUntil` sets a cooldown, `hub.noteEngineFailure` records it, `nextEngine` returns the next candidate and `logSwitch` emits `engine_switch`. With none left, `attempt.settle()` logs the held error; success calls `clearEngineFailures`, limits go to `hitLimit`, edge blocks to `edgeBlocked`, others to `classifyUserError`. A stop in `catch` appends `done`. `finally` is the checkpoint: `settleMemory` commits staged memory only on a clean done, `countTurnForReview` schedules a memory tidy, running and redaction state are deleted, `endTurn(storage, turnId, outcome, Date.now())` closes the row. A non-done outcome pauses the queue; a done one clears `usage_limits` and calls `drainQueue`, `nameThread`, `refreshChatGit`. `Sandbox.runAcpTurn` brackets the CLI with `beginCheckpoint`/`finishCheckpoint` under `/workspace/.checkpoints/`, emitting `changes` with a `CheckpointRef`; `restoreCheckpoint` backs `revertFiles`, `resealLogins` saves rotated logins. The gates (`turn.stop.signal.aborted`, `isDisabled`, `pausedQueues`, `openTurnOf`) are checked at entry, before effects, and after awaits.

## Engines and credentials

Engines are data. `ENGINES` in `@vex/engines/catalog` holds `EngineProfile` rows; `engineById()` and `DEFAULT_ENGINE` (Workers AI) resolve them. Each row has `kind: "api" | "cli"`, `protocol: "ai-sdk" | "acp"`, a `keyProvider`, a `defaultModel`, and ACP modes (`acpMode`, `runnerAcpMode`, `readOnlyAcpMode`). `runEngine` (`@vex/engines/run-engine`) dispatches on `protocol`; a `cli` profile routed through the AI SDK is refused.

### API-model engines

Workers AI (`workers-ai`, `keyProvider: null`) is the zero-setup default: `modelFor` (`@vex/engines/api-models`) builds it from the account's AI binding with no user key. Anthropic, OpenAI, Google AI and OpenRouter are bring-your-own-key rows: `VENDOR_MODELS` builds each vendor's `@ai-sdk/*` model with the user's key and `modelFor` passes `vendorKey: "request"`, so AI Gateway never pays and the user's provider account bills. `streamAiSdk` (`@vex/engines/ai-sdk`) maps `streamText` to `EngineEvent`s. Every call goes through AI Gateway, tagged with `userId`/`botId`/`turnId` metadata. The BotAgent gets a key per turn through `UserHub.getApiKey` over DO RPC (`setup.apiKeyOf` in `turns.ts`); the key never enters the event log. A bot's `background_model` is applied by `turnBot` in `turns.ts` for routines, check-ins and other background turns.

**Models and effort.** `UserHub.listModels` serves cached lists from `model_lists` (stale-while-revalidate, `MODEL_LIST_TTL_MS` six hours); `fetchModels`/`refreshModels` and `noteCliModels` keep them fresh, and `@vex/engines/model-lists` (`listModels`) and `@vex/engines/model-catalogs` provide the provider calls. `defaultModel` is only the first choice. `loadModelsDev` (`@vex/engines/models-dev`) fetches and caches the trimmed models.dev catalog; `modelFacts`, `withFacts` and `FACT_SOURCES` (`@vex/engines/model-facts`) map each engine to its provider and attach context window, inputs and price. Codex and Claude Code read OpenAI/Anthropic entries for capabilities only and price as `{ kind: "plan" }`. Reasoning level lives in the model id as `model[level]`; `splitEffort` (`@vex/engines/effort`) separates it and `effortOptions` maps it to OpenAI/OpenRouter `reasoningEffort`, Anthropic `effort` or Google `thinkingConfig.thinkingLevel` (unknown levels and Workers AI yield none). `streamAiSdk` applies it as `providerOptions`. `groupModels` (`@vex/engines/model-groups`) folds level variants into one picker entry.

### Subscription CLI engines

`codex` launches `codex-acp`; `claude-code` launches `claude-agent-acp` (`acpLaunch` in `@vex/engines/acp-profiles`). Sign-in is owned by the vendor CLI, not by Vex: there is no ChatGPT OAuth client code. `loginFlow` (`@vex/engines/cli-login`) returns the command, a throwaway state-dir env (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`) and the login file. Codex runs `codex login --device-auth` and yields a device link/code (`kind: "device"`); Claude Code runs `claude auth login --claudeai` and the user pastes back the code (`kind: "paste"`). `parseLoginPrompt` builds a `LoginPrompt` valid for `LOGIN_TTL_MS` (15 minutes). `UserHub.startEngineLogin`, `engineLoginStatus` and `submitEngineLogin` drive the Sandbox's `startLogin`/`collectLogin`/`submitLoginCode`; a pending sign-in lives in Sandbox storage so it survives DO eviction. The CLI's own `auth.json` / `.credentials.json` is handed over once and sealed as `codex-auth` / `claude-auth`. `acpLaunch` writes that file with `login: true`; if the CLI rotates its refresh token, `UserHub.resealLogin` stores the new contents. Adapters start from a clean environment (`childEnvironment` on a runner, explicit env in the container) so a stray `ANTHROPIC_API_KEY`/`OPENAI_API_KEY` never moves a plan off the subscription. Engine accounts belong to one user and are never shared or transferred. Hosted Codex use of a ChatGPT plan needs OpenAI approval, so the local runner is intended; hosted Codex may use an OpenAI key instead (`credentialsFor` falls back to `openai`/`anthropic` keys). Plan windows are read by `readClaudeUsage`/`readCodexUsage` (`@vex/engines/plan-usage-fetch`) with parsers in `@vex/engines/plan-usage` (`claudePlanToken`, `codexPlanToken`, `parseClaudeUsage`, `parseCodexUsage`); tokens are never refreshed there, and a stale reading waits for the CLI's next re-seal.

### Typesafe

TypeSafe is not a turn engine. The `typesafe` key is sealed in UserHub like any other API key and read with `getApiKey("typesafe")`. `chooseOrb` (`@vex/engines/orb-choice`) asks Jev for a new bot's orb family/finish/variant; with no key or a failure, a stable local choice is used. `classifyGreetingContext` (`@vex/engines/greeting-context`) classifies a Home request for the contextual greeting experiment, hard-disabled by `GREETING_JEV_ENABLED`. It is excluded from engine `keyProvider` types and rejected by `modelFor`.

### Isolation, storage and rotation

Every credential lives in the owning user's UserHub (`api_keys`: `provider`, `ciphertext`, `iv`, `last4`, `added_at`), keyed by `userId`. `ownsInstance` and `parseAgentPath` (`@vex/auth/access`) confine each user to their own hub, bots and rooms; `getApiKey` and `credentialsFor` are DO RPC for that user's BotAgents only, never browser callables. `mintTurnToken`/`verifyTurnToken` (`@vex/auth/turn-token`, HMAC `GATEWAY_SECRET`, `TURN_TOKEN_TTL_MS` 30 minutes) scope a CLI's gateway calls to one turn; the container holds no Vex credentials. Secrets are sealed with `seal` (`@vex/vault/sealing`, AES-GCM, context `api_keys:<provider>`) under `deriveUserKey` (`@vex/vault/user-key`, HKDF-SHA256 of `MASTER_KEY` with `userId`, label `kriyabot/user-key/v1`). `openWithAny` opens with current and previous keys; during a rotation `MASTER_KEY_PREVIOUS` is set and `UserHub.resealOld()` runs on start, while `getApiKey` re-seals on read (`keyIndex > 0`). `SecretRedactor`/`credentialValues` (`@vex/vault/redact`) keep key and login strings out of logs, as detailed in Security and privacy design.

## Tools, MCP, and browser

Every bot action is a data row. A `ToolDef` has a `name`, `effect` (`read`/`write`/`destructive`), `actionClass`, optional `defaultMode` and `origin` (`builtin` or `mcp`). Rows are derived per turn, never stored: built-ins from code (`BUILTIN_TOOLS` in `@vex/tools/builtin-catalog` plus the memory, reply, report, history, secret, engine-status and browser catalogs); MCP tools from agents SDK state via `mcpToolDefs` (`@vex/tools/mcp-catalog`). Durable facts: `bot_mcp_servers`, `bot_mcp_tools_off` and the BotAgent `rules` table. MCP effect comes from `readOnlyHint`/`destructiveHint`; with neither, `guessesReadOnly` uses a verb heuristic, else `write`. `modelToolName` makes a model-safe `server__tool` name.

### The rule and card gate

`runTool` (bot-agent `tools.ts`) handles every call. It appends `tool_start`, fingerprints the call (`callFingerprint`: name plus key-sorted JSON), and stops runaway repeats (`isRunaway`, five) and cycles (`isCycling`, a 2–4-step run repeated three times). A read-only turn may only call `read` tools. `decide()` (`@vex/rules/decide`) picks one mode: saved rule, else `defaultMode`, else effect default (reads allow, writes and destructives ask). In background turns `ask` becomes `block` unless the tool reads; a chat approval mode can relax `ask`. `block` returns `BLOCKED_OUTPUT`. Handoff, question and secret tools skip the card, since the card is the user's own act. Otherwise `approve()` posts an `approval` event and waits for allow, deny, allow-for-turn, always or expired. `turnApprovalKey` limits "for this turn" to `tool:<name>` or a CLI ask's kind, never an exact command or delete; a denial adds the action class to `turn.declined`. `cliPermission` applies the same gate to CLI permission asks via `cliActionClass`. Every call ends in `tool_end`; the model sees at most 12,000 characters with a cut note (`mcpResultText`).

### MCP gateway and connectors

`/gw/mcp` is the one tool surface for every engine. Its turn token (HMAC over user, bot, thread, turn; 30-minute expiry) is verified at the entry, then `gatewayRequest` serves only a running turn's own tool rows. Stateless Streamable HTTP, JSON only: `initialize`, `ping`, `tools/list`, `tools/call`. Built-ins run in-process; MCP tools go through `UserHub.callMcpTool`. `gatewayCallId` is `gw-` plus a SHA-256 prefix of turn id, JSON-RPC id and fingerprint, so a CLI resend joins the same call via `gatewayCalls`; a deliberate repeat gets a new id. An SSE `tools/call` gets progress every 20 seconds (`GATEWAY_KEEPALIVE_MS`), so a call waiting on a card outlives the CLI's 60-second timeout.

The UserHub is the only MCP client. `SealedMcpOAuthProvider` seals tokens under `mcp_tokens:<serverId>`. Connectors come from a curated directory (`@vex/tools/mcp-directory`); public registry search is unvetted, and self-unregistered servers (GitHub) take a bearer token. First-party Gmail and Calendar (`kriya://gmail`, `kriya://google-calendar`) call Google's APIs via `native-tools` with `gmail.modify` (never delete) and calendar scopes; their sign-in runs in the hub (`mcp-oauth-clients`, `mcp-fixed-grants`): PKCE, `state` = `<nonce>.<serverId>`, sealed grants in `mcp_grants`, one refresh a minute before expiry. Tokens never leave the hub. Vex is also an MCP server at `/mcp`, scopes `kriyabot:read`/`kriyabot:act`, tools like `list_bots`, `inbox`, `message_bot`, `answer_card`; bots still ask before changes.

### Secret redaction

The redaction boundary and its methods are described in Security and privacy design. Tool-specific pieces: a `request_secret` value travels over RPC only and is sealed in the BotAgent `secrets` table under `bot_secrets:<botId>:<name>` with a user-derived key, re-sealed on `MASTER_KEY` rotation. `redactSecrets` scans text before memory writes. `secret_fetch` injects only on the secret's exact https origin, follows no redirects, and redacts response echoes; `list_secrets` shows no values. Cards, Desk posts and commitment commands are refused if redaction would change them.

### Browser, URL checks and teaching

`@vex/browser` gives one tab per chat on Browser Rendering (`env.BROWSER`), in BotAgent memory, closed after five idle minutes. `browser_open`, `browser_snapshot`, `browser_screenshot` are reads (allowed by default); `browser_click`, `browser_type` are writes (ask by default, blocked in background), all under rule key `browser`. The snapshot script numbers visible controls with `data-kb-ref` (click and type take the number), pages text at 6,000 characters, masks form and editable values even when mirrored across lines, and hides URL userinfo, query values and fragments. Screenshots are JPEGs kept newest-50 and served only to the owner; a CDP screencast streams the screen. `browser_handoff` gives the tab over on a card with a short-lived Live View link that is never logged. `browser_teach` records clicks, field changes and submits via `page.exposeFunction` and an injected script, values as `[hidden]`; the model gets pages and numbered steps and writes a skill with `skill_save`. Sign-ins are sealed in the hub as `BrowserProfile`s.

`checkUrl` is the network boundary: http(s) only, literal private hosts and ranges refused, otherwise public-looking names resolved via Cloudflare DNS-over-HTTPS (A and AAAA, cached 60 seconds), refusing any private answer. Request interception repeats the check for redirects, frames and subresources, allows `data:`/`blob:`, bypasses service workers. The address check and its documented limits are described in Security and privacy design.

## Runner, worktrees, and local execution

CLI bots run either in the cloud Sandbox or on the user's computer through `@vex/runner`: one WebSocket to the user's `RunnerHub` plus the ACP adapters (`codex-acp`, `claude-agent-acp`) that drive the unmodified vendor CLIs. It uses only Node APIs and runs under Bun or Electron. Two hosts ship it. The **built-in runner** lives in the desktop app's main process, pairs at launch ("Use this computer"), and starts adapters with the app's binary as Node (`ELECTRON_RUN_AS_NODE=1`). The **user's own runner** is the standalone CLI (`bun run runner`, a launchd/systemd service); it has no auto-update and pairs by typed token. Only the app passes `preview` to `startRunner`, so previewing is app-only.

**Pairing and protocol handoff.** Settings creates a one-time code (10 minutes) in the `RunnerHub`. The CLI spends it at `POST /runner/pair` and saves `{url, userId, runnerId, secret}` to `~/.vex/runner.json` (mode 600); the hub keeps only the secret's SHA-256. Every request and the socket carry `Bearer userId.runnerId.secret`. The runner dials `/runner/connect`; the hub accepts a hibernatable socket tagged by runner id, replacing any older one. `hello` carries version, protocol (`RUNNER_PROTOCOL`, now 3), capabilities, and the turns still held; the hub answers `welcome {resume, drop}`, and turn messages flow only after it, so replay comes first. Capabilities are free strings (`resume`, `steer`, `restore`, `projects`, `worktrees`, `git`, `preview`, …); a runner missing one is refused that work with "update your runner", not given the wrong folder. Pings are auto-answered so they never wake the hub; 50 s of silence makes the runner reconnect with jittered backoff.

Turn messages carry `seq` 1, 2, 3…, and a `TurnLog` keeps up to 5000 unacked ones. A dropped socket leaves the turn running: the hub holds it for a 3-minute grace, the runner replays after the hub's `seq`, and the hub resends answers and stops it missed. A seq gap, a restart, or 10 minutes of silence fails the turn.

**Project binding and place.** A bot is who, a project is where (a folder on one runner with a team of bots), a chat is one bot in one place. Its project (`project_id`, `environment`, `worktree_path`, `branch`) and place (`runs_on`: NULL, `cloud`, `runner:<id>`) are bound before the first message, then fixed. The pure `projectTurn` yields the bot's folder, or a `RunnerProject` only when the project exists, sits on the chat's runner, and the bot is on its team; otherwise the turn is refused. Cloud chats have no projects.

**Worktrees and setup.** A worktree chat's slug is `chatSlug(botName, botId, threadId)` (e.g. `eng-supervisor-3-17`), matching `^[a-z0-9][a-z0-9-]{0,79}$`; the branch is `<prefix><slug>` (default `vex/`), the folder `<project>/.vex/worktrees/<slug>`. `ensureWorktree` skips a folder that already has `.git`, validates the branch, adds `.vex/` and `.kriya/` to `.git/info/exclude`, runs `git worktree add` from the current commit, then the project's setup command, each a tool row in the chat. Setup uses the user's shell environment, a 20-minute cap and the last 20k characters of output. Failure or cancellation removes the new worktree and branch, though git can refuse. Removal uses `git worktree remove --force` then `git branch -d` (merged only), refused while a turn runs there.

**Cancellation and kill escalation.** Stop sends `turn.cancel`, which aborts the turn and rejects pending asks. Adapters lead their own process group. Shutdown is gentle on purpose: close stdin and wait 1.5 s, SIGTERM the leader only and wait 2 s, poll for the group to empty, then SIGKILL the group. This protects Claude Code's rotated OAuth token, saved by a `security` child; a signal mid-write would spend it. Setup commands and runner exit use the same escalation.

**Path safety.** `projectPathProblem` requires an absolute path, no `.`/`..`/empty parts, inside the home but not the home itself. The runner checks the sent path, resolves it, and checks the real path against the real home again, so symlinks cannot escape. `childEnvironment` keeps PATH, locale and SSH agent but drops Node/Bun/Electron/Vex switches and vendor API keys or base URLs, so a stray key cannot move a subscription CLI off its plan. Attachment and skill writes are containment-checked; only registered project paths are sent.

**Checkpoints and file tools.** Before and after each turn the runner captures the folder into a shadow repository under `<root>/.checkpoints/…`, never in the user's repository, and emits a `changes` event with files and patch. Chat and turn refs (`refs/kriya/...`) survive gc; turn refs appear only when files changed. `files.restore` reverts to a ref after saving current state as `refs/kriya/undo`, refused while a turn runs there. Worktrees get their own shadow repository. Skills go to `.agents/skills`/`.claude/skills` in a bot folder, attachments under `attachments/<seq>/…`.

**Pre-rename compatibility.** The runner still reads `~/.kriyabot/runner.json` when the Vex one is absent, uses `~/kriyabot-workspace` when it is the only workspace, and keeps `.kriya/` paths in repositories. Checkpoints read `refs/vex/...` beside `refs/kriya/...`, and old services (`dev.kriya.runner`, `kriya-runner.service`) are removed when the Vex service takes over.

## Desktop shell architecture

`apps/desktop` is an Electron 45 app: the whole React UI in one sandboxed window plus this computer's local runner in the main process, so a user installs one app instead of running the CLI. `src/main/main.ts` is the entry; `src/preload/preload.ts` is the only channel from page to OS. Bun bundles main as ESM (`main.js`) and preload as CJS (`preload.cjs`, because sandboxed preloads cannot load ES modules); Vite builds the renderer.

### Main process and startup

The main process is single-instance. Before `ready` it leaves the internal `app` name as "Kriyabot" (see Decisions), moves the old Kriyabot data folder forward to `Vex`/`Vex Dev` when none exists at the new path, and registers `app://` as a privileged standard, secure, CORS-enabled scheme. Display uses `APP_DISPLAY_NAME` ("Vex"). On `ready`, `start()` loads the login shell's environment (PATH, `SSH_AUTH_SOCK`, locale), restricts permissions, limits WebRTC (`disable_non_proxied_udp`), installs the page protocol and request signing, migrates legacy storage, creates the window, then starts the icon, IPC, menu, runner and updater. macOS keeps the app alive in the Dock when the window closes; elsewhere closing quits, after a confirm that always warns while local turns are running.

### `app://vex` origin and legacy migration

The UI is served from `app://vex`, a privileged custom scheme registered before `ready`. `app-protocol.ts` serves built files from disk (or proxies to Vite in dev for hot reload at the same origin), applies a strict CSP (`csp.ts`: scripts from the app, connections only to the API origin and its sockets), and proxies `/api/*` through a separate in-memory session (`kriyabot-api`). The proxy forwards only a small header set, attaches the encrypted `safeStorage` session token as a Bearer header, adds `X-Kriyabot-Client: desktop/<version>` and `Origin: app://vex`, and strips `set-auth-token`/cookies from responses so the page never holds the token. WebSocket handshakes go straight to Vex's host and are signed by a request hook instead.

The pre-rename host `app://kriyabot` is still served, but only to carry localStorage across. Because storage is per origin, a one-shot migration (`origin-storage.ts`) opens a hidden document at the old origin, reads its keys, and writes only app-owned ones (`kriyabot-`/`kriyabot:` renamed to `vex-`/`vex:`) into the new origin when absent, then sets a `vex-origin-migrated` marker so a deleted draft never comes back. A failed read leaves the marker unset and retries next launch. Data folders and the workspace (`vex-workspace`, with `kriyabot-workspace` adopted when it is the only one) are moved the same way. Both `vex://` and legacy `kriyabot://` links are registered and routed to in-app pages.

### Window hardening and external links

`window.ts` creates a `BrowserWindow` with `contextIsolation`, `sandbox`, no Node, `webviewTag: false` and spellcheck off. macOS uses a hidden-inset title bar with traffic lights placed in the sidebar header; Linux keeps the system frame. `harden()` confines navigation to `app://vex`: off-app links open only in the system browser and only when `http(s)/mailto`, `<webview>` is refused, and new windows are allowed only for app pages or a blank window the page fills itself. Per-session permission handlers grant only clipboard-write, notifications, fullscreen and media (microphone needs a macOS media prompt) to app pages alone.

### IPC bridge

The preload exposes `window.kriyabotDesktop` (`DesktopBridge` from `@vex/protocol/desktop`): `apiOrigin`, `setTheme`, `setBadge`, `notify`, `onNavigate`, `pickFolder`, window-blur, local plan usage, `find` (`start`/`stop`/`onResult` via `findInPage`), runner `status`/`pair`/`unpair`/`onStatus`, and update `ready`/`onReady`/`restart`. `ipc.ts` re-validates every call: only the main window's top frame on `app://vex` is trusted, and all inputs run through Zod schemas. Push channels carry runner status and update-ready events.

### Local runner

`RunnerHost` owns the built-in runner. Pairing spends a one-time token at `POST /runner/pair` on the app's own origin and stores the config encrypted with `safeStorage`; a pairing made for another origin is ignored, and Linux without a keyring is refused. Adapters run with the app's own binary as Node (`ELECTRON_RUN_AS_NODE=1`, dropped by a one-line boot shim), from a clean `childEnvironment`, with Codex's native binary as `CODEX_PATH`. `powerSaveBlocker` holds off sleep during turns. Pairing turns on Open at Login; unpairing stops the runner.

### Icon, theme boot, updates and build

`app-icon.ts` sets a light/dark composing orb and animates it on Dock (macOS, via an Accessibility addon) or Windows taskbar hover, following OS appearance by notification; reduced motion stops it. The preload marks `<html data-desktop>`, and `theme-boot.js` applies the saved theme and tokens before first paint, reading legacy `kriyabot-*` keys directly; `setTheme` keeps native chrome in sync. `updater.ts` uses `electron-updater` against GitHub Releases (packaged builds only): first check at 15 s, then every 4 hours, installed on quit, with an in-app "Update ready" pill and a Restart that runs the normal quit. `scripts/build.ts` bundles and compiles the macOS blur/Dock addons; `scripts/package.ts` installs ACP adapters into `Resources/runtime` outside the asar and runs electron-builder with hardened runtime, entitlements and fuses (`runAsNode` on).

## UI design system

The visual language is a single cool-grey sheet with hairlines, not a stack of tonal cards. One accent, silver, carries no meaning by itself; state reads through brightness, shape and words. Tokens live in two places: `app/styles/index.css` defines the stylesheet defaults, and `shared/lib/theme-tokens.ts` derives an equivalent set at runtime for user themes. Shared components live one-per-file under `shared/ui/` and are imported from `@/shared/ui/<name>`.

### Typography

The UI face is **Geist Variable** (`--font-ui-family`, from `@fontsource-variable/geist`); code uses **Geist Mono Variable**. `--font-display-family` points back at Geist, so headings share one voice. Self-hosted Geist Serif and Pixel Circle serve `--font-serif` and `--font-pixel`. Dotted display uses variable **Bitcount Prop Single / Bitcount Single** (100–900) via `--font-dotted` and `--font-dotted-fixed`, with a mono pre-load fallback.

The base is 13px (`--app-font-size-ui`) with a fixed scale: `--app-font-size-ui-lg` 14, `-sm` 12, `-xs` 11, `-2xs` 10, `-meta` 11, `-timestamp` 9; chat adds `-chat` 13, `-chat-code` 12, `-chat-meta`/`-chat-tiny` 9. In `@theme inline` these map to Tailwind steps: `text-md` 13 (body, chat prose, inputs, buttons), `text-sm` 14 (the unchanged Tailwind default), `text-xs` 12, `text-2xs` 11, `text-3xs` 10, `text-4xs` 9, `text-lg` 18. The `text-md` name exists because `cn` (a fixed `tailwind-merge`) treats an unknown `text-*` as a colour and drops it when a real colour follows; steps use names it knows as sizes and carry no line height. Body text keeps the font's own tracking (`letter-spacing: normal`, `font-synthesis-weight: none`) and is antialiased.

### Semantic colour and light/dark derivation

Every surface is one tone plus a wash of ink over it. Light: page `--background` `hsl(240 0% 97%)` (`#f7f7f7`), ink `--foreground` `hsl(240 0% 18%)` (`#2e2e2e`), hairline ink 18%, hover 6%, selected 9%, selection 13%. Dark: page `#0a0a0a`, ink `#f2f2f2`, hairline 14%, with the same 6/9/13% state washes. Hue is 240 at 0% saturation, so greys read faintly cool.

Components read shadcn-style names: `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`. Two renames matter: `--accent` is the neutral hover fill (silver tint moved to `--accent-tint`), and `--input` is the border colour (control fill is `--control`). Extras include `--hover`, `--hover-strong`, `--selection`, `--text-secondary`, `--text-tertiary`, `--link`, `--success`, `--warning`, `--info`, `--skill`, `--mention`, `--series-1..6`, `--chart-1..5`, and status tokens (`--status-success`, `--status-failure`, `--status-open`, `--status-merged`, `--status-neutral`).

Theming derives all of this from five `ChromeTheme` inputs: `accent`, `surface`, `ink`, `contrast` (0–100), and `semanticColors` (`diffAdded`, `diffRemoved`, `skill`). A fixed `WASH` table supplies surface 3%, muted 6%, hover 6%, selected 9%, selection 13%, hairline 18% light / 14% dark, popover 0% light / 6% dark. `deriveVariables` mixes ink over the theme's surface (`step`), scales washes by `1 + contrast/200`, and emits the custom properties; `text-secondary`/`text-tertiary` are ink at 0.78/0.5 light and 0.62/0.42 dark. Light popovers equal the page; dark ones lift a step. Presets in `theme-presets.ts` (Ayu, Catppuccin, Dracula, GitHub, Nord, legacy `vex-orange`) supply those colours. When the selection is the default `kriyabot` preset unchanged, `themeVariables` returns `null` and the stylesheet defaults apply verbatim.

### Spacing, radius, and depth

`--radius` is 0.625rem (10px); the `@theme inline` scale multiplies it: `sm` ×0.6, `md` ×0.8, `lg` ×1, `xl` ×1.4, `2xl` ×1.8, `3xl` ×2.2, `4xl` ×2.6. Special radii: `--radius-user-message` 1rem, `--composer-radius` 1.2rem, `--app-inset-radius` = radius ×1.3 with a 3px inset gap and 0.5px inset border. Layout tokens set the rail at `calc(3.25rem - 1px)`, sidebar 16rem, header 44px, chat column 46rem. Spacing uses Tailwind's `--spacing(n)` scale, with `calc(--spacing(n) - 1px)` for hairline-precise borders (for example button padding and `h-7`/`h-9` sizes that shrink at `sm:`). The `squircle` utility opts into `corner-shape: squircle` where supported.

Depth is deliberately shallow: sidebar, shell and content share the page tone, divided by `--border`. Raised surfaces are `--secondary` (ink 3%) and `--muted` (ink 6%, skeleton bones); chat bubbles and code surfaces are 6% ink washes; floating menus use a near-solid `--overlay-surface` (popover 88%) because an ancestor's blur cannot be trusted. Shadows come from `--shadow-composer`, `--shadow-floating` and `--shadow-dialog`. `--glass-fill`, `--glass-base` and `--glass-edge` are reserved for elements that float over a scene, never for content that moves with scroll.

### Focus and contrast

The focus colour is `--ring` (ink 55% light, 45% dark). Interactive primitives use `focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background`, with offset removed on flat variants; `Input` uses an inset `outline-2 outline-foreground` so the ring stays visible inside clipped containers. Globally, `*` gets `border-border outline-ring`. Contrast is enforced in derivation: `onFill` picks black or white by luminance ratio for on-fill ink, and `readableOnSurface` keeps a semantic hue when it clears 4.5:1, otherwise moving it toward the clearer extreme (brand and warning text target 4.55). `--destructive-foreground` is on-fill ink only, never a tint or page text.

### Primitives and composition

Primitives wrap **Base UI** (`@base-ui/react`) or **cmdk**, styled shadcn-style with `data-slot` attributes and a `cn` class merge. `Button` and `Badge` use `cva` for variants and `@base-ui`'s `useRender` + `mergeProps` for polymorphism via a `render` prop; Button exposes variants (default, secondary, outline, ghost, subtle, destructive, destructive-outline, prominent, circle, link), a size scale with matching icon sizes, and a `capsule` corner option. Compound families use a root plus named parts: `Card` (Header/Title/Description/Action/Content/Footer), `Dialog`, `Popover`, `Command`, `Empty`, `SettingsSection`/`SettingsCard`/`SettingsRow`. `Tooltip` imports `floatingSurfaceClassName` and `floatingMotionClassName` from `popover.tsx` so all overlays share one shell and one 150ms scale-98/fade motion. `StatusChip`/`StatusDot` carry a six-tone map; `ScrollArea`, `Separator`, `Skeleton`, `SegmentedControl` and `QuietPicker` compose smaller primitives. Callers pass `className` last so overrides win. Tailwind v4 ties it together: `@import "tailwindcss"` plus `tw-animate-css`, `@custom-variant dark` (covers both `.dark` and OS `prefers-color-scheme` with `:root:not(.light)`), `@theme inline` for token-to-utility mapping, `@utility` for one-off helpers, and `@apply` inside `@layer base`.

## Information architecture

Vex's UI is a single TanStack Router file tree in `apps/desktop/src/renderer/routes`, served from the Electron page origin `app://vex`. The router uses intent preloading, scroll restoration, and phone-only view transitions (`router.tsx`, `shared/lib/screen-transition.ts`); the main process falls back to `index.html` for any app path, so every route is a valid deep link. Screens on the tab set (Home, Inbox, Routines, Settings, bots gallery) show the bottom tab bar; chats, rooms, and settings sections slide in as pushed screens.

### Compact route tree

```
__root__                         root: query cache, tooltips, error + not-found
├─ /sign-in                      ?redirect, ?ticket, ?handoff, ?google
├─ /sign-up                      ?invite
└─ /_authed                      pathless: auth guard, live providers, AppShell
   ├─ /                          Home
   ├─ /inbox
   ├─ /routines
   ├─ /bots/new
   ├─ /bots/gallery
   ├─ /bots/$botId               parses botId; bare Outlet
   │  ├─ /                       Chat (?thread, ?ask, ?at)
   │  └─ /settings               BotSettingsLayout
   │     ├─ /                    Profile
   │     ├─ /memory  /routines  /template
   │     └─ /engine  /tools  /skills  /webhooks
   ├─ /rooms/new
   ├─ /rooms/$roomId
   ├─ /projects/$projectId
   └─ /settings                  SettingsLayout; index redirects to /settings/engines
      ├─ /engines  /mcp  /memory  /appearance  /notifications  /advanced  /people
      └─ /api-keys  /runners  /projects  /skills  /browser   (advancedOnly)
```

### Shells and outlets

Three nested frames own the chrome. `__root` supplies the `QueryClientProvider` and `TooltipProvider`, installs desktop navigation/theme/glass hooks, and renders the router `Outlet`, with dedicated error and not-found screens. The pathless `_authed` route guards every signed-in page (`beforeLoad` redirects to `/sign-in?redirect=…`), wraps the tree in `BotConnectionProvider`, `HubProvider`, and `AlertProvider`, and renders `AppShell` plus the toast viewport. `AppShell` is the durable sidebar/inset frame: its `SidebarInset` holds the page `Outlet` and the mobile tab bar. Two nested frames add local navigation: `bots/$botId` only parses the numeric `botId` and passes it down; `bots/$botId/settings` renders `BotSettingsLayout`; and `settings/route` renders `SettingsLayout`. Each of those frames has its own `Outlet` for the open section.

### Navigation model and sidebar roster

The desktop sidebar is context-sensitive. On normal pages it shows, in order: Home, Inbox (with a "needs you" badge from inbox items plus desk cards), Routines, a dedicated Vector row, the Bots roster, Projects, and Rooms, with a footer holding the user menu, plan usage, and a Settings link. The bot roster splits bots into pinned, main, folding named sections, and a folded Hidden group; rows open `/bots/$botId`, carry status dots and context menus (chat, settings, engine, routines, pin, rename, mute, pause, hide, delete), and support ⌘1…⌘9 jump keys. Project rows open `/projects/$projectId`; rooms open `/rooms/$roomId`. When the URL enters settings the same sidebar swaps to `SettingsNav` (a "Back to app" row plus grouped sections, with admin gating); when a bot's settings are open it swaps to `BotSettingsNav` (a back-to-chat row plus that bot's sections). On phones the sidebar becomes a sheet and the bottom tab bar covers the top-level pages.

Settings sections are defined once in `pages/settings/ui/settings-layout.tsx` and grouped under "Bots run on" (Models & Plans; API keys, Computers, Projects), "What bots can use" (Connected apps, Skills, Browser sign-ins, Memory), "App" (Appearance, Notifications, Advanced), and "Workspace" (People, owner/admin only). `advancedOnly` sections stay out of the main list and are reached through Advanced; `/settings` redirects to Models & Plans. Bot settings sections are defined in `pages/bot-settings` under General (Profile, Memory), Automation (Routines), Sharing (Template), and Advanced (Engine, Tools, Skills, Webhooks), with phone tabs mirroring the sidebar.

### Command palette

`⌘K`/`Ctrl+K` toggles the palette from `app/layout/command-palette.tsx`; its search body is lazy-loaded on first open. `command-palette-dialog.tsx` offers "Go to" (Home, Inbox, Settings, and searched bots/rooms), the current bot's chats, "New" (bot, room), theme switches, per-bot "Edit …" entries, and all settings sections filtered by admin role. An "Ask Vector" action and a trailing "Ask Vector: …" button on a search navigate to Vector with `?ask=`.

### Deep links

`main/urls.ts` resolves the OS `vex://` (and legacy `kriyabot://`) scheme: `vex://settings/mcp` → `/settings/mcp`, `vex://invite/<code>` → `/sign-up?invite=…`, and `vex://signed-in?ticket=…&handoff=…` (or `?error=…`) → `/sign-in` with redemption params. Clicked notifications and invites arrive through the desktop bridge's `onNavigate`, which `useDesktopNavigation` pushes into history. Chat deep links use `?thread=`, `?ask=`, and `?at=` on `/bots/$botId`; sign-in carries `?redirect=`.

### FSD mapping

Layer order is `shared → entities → features → pages → app/layout → routes`. `routes/` is thin glue only: parse/validate params and search, prefetch via loaders, handle redirects, and render one page component. `pages/<slice>/` holds route-level assemblies (`ui/`, plus `model/`, `api/` where needed) and exposes a public API from `index.ts`; nested settings and bot-settings live as slices there. `app/layout/` holds the cross-cutting shells and navigators, `features/` holds named interaction modules, `entities/` holds domain views, and `shared/` holds UI, API, auth, hooks, and libs. Pure logic and side effects stay in separate files, so a `model/` module imports nothing that performs I/O.

## Screen inventory

Every user-facing screen in the desktop renderer, grouped by top-level area. The page directory is the FSD slice under `apps/desktop/src/renderer/pages/` that owns the screen; route files are thin wrappers. "State" is what the screen keeps while open, not route params or shared queries it only reads.

### Auth

- **Sign in** — `/sign-in` · `pages/sign-in` — Email/password or Google sign-in; dev builds add a local-owner shortcut. State: `error`, `finishing`, `handoff` (nonce/verifier in sessionStorage), form values.
- **Sign up** — `/sign-up` · `pages/sign-up` — Create an invite-only account, invite code prefilled from the link. State: `error`, form values (name, email, password, invite).

### Home

- **Home** — `/` · `pages/home` — Greet the user, take a request for Vector, show a needs-you pill and up to three bot shortcuts. State: `bots`/`inbox`/`desk` queries, stored greeting history, `now` clock.

### Chat

- **Bot chat** — `/bots/$botId` (index) · `pages/chat` — The core screen: thread list left, live timeline and composer right. Shows messages, tools, cards, plans, changes, second opinions and side chats. State: `useBotThread` (messages, cards, tool calls, queue, busy, changes, pins, history), composer draft/stash, `side`, `changesTarget`, `rewind`, `coldAsk`, second opinion.
- **Project detail** — `/projects/$projectId` · `pages/project` — A project's folder, runner and team, plus its chats or settings in one tab. State: `tab`, `starting`/`startWith` dialog, `useProjectChats`.

### Inbox

- **Inbox** — `/inbox` · `pages/inbox` — Everything needing the user across bots: cards, limits, replies, desk notes and commitments, grouped and actionable. State: `filter` search param, inbox/desk/bots/commitments queries, `now`, pending row actions.
- **Routines overview** — `/routines` · `pages/routines` — Cross-bot view of schedules, next runs and last results, with run/pause/preview controls. State: overview query, `preview` dialog, pending command.

### Rooms

- **Room chat** — `/rooms/$roomId` · `pages/rooms` — Shared chat between the user and several bots; bots reply in turn, `@` targets one. State: `useRoom` (messages, `working`, pins, history), composer draft, `editing` dialog.
- **New room** — `/rooms/new` · `pages/rooms` — Name a room and pick the bots that share it. State: bots query, `RoomForm` values.

### Gallery

- **Bot gallery** — `/bots/gallery` · `pages/bot-gallery` — Browse, filter and search built-in and shared templates, then add one as a new bot. State: `category`/`q`/`template` search params, deferred query, templates query.

### Bots

- **New bot** — `/bots/new` · `pages/new-bot` — Create a bot from a name and role, with a live-generated avatar. State: form (name/role), avatar `preview`, `failedInput`/`retry`.
- **Bot settings frame** — `/bots/$botId/settings` · `pages/bot-settings` — Shared layout for one bot's settings: bot lookup, mobile section strip, nested outlet. State: bot from roster query.
- **Profile** — `…/settings` index · `pages/bot-settings` — Edit name, role and avatar; pause background work; delete the bot. State: form, pause state, unsaved-changes guard.
- **Memory** — `…/settings/memory` · `pages/bot-settings` — Edit the bot's persistent memory. State: memory card form.
- **Routines** — `…/settings/routines` · `pages/bot-settings` — Create and edit the bot's scheduled and watch routines. State: routines query, `Editing` draft, recent runs.
- **Template** — `…/settings/template` · `pages/bot-settings` — Publish the bot as a shareable template. State: publish form.
- **Engine** — `…/settings/engine` · `pages/bot-settings` — Pick the bot's engine and model, with fallback. State: engine picker selection.
- **Tools** — `…/settings/tools` · `pages/bot-settings` — Control tool access and store tool secrets. State: access toggles, secrets form.
- **Skills** — `…/settings/skills` · `pages/bot-settings` — Attach skills the bot can load. State: skill selection.
- **Webhooks** — `…/settings/webhooks` · `pages/bot-settings` — Set up webhooks and their text filters. State: webhook form, filter dialog.

### Settings

`/settings` redirects to `/settings/engines`. `pages/settings` owns the frame and all twelve sections; the layout keeps the pathname, admin gating and a nested outlet.

- **Models & Plans** — `/settings/engines` — Engine catalog, account plans, sandbox. State: engines/keys queries, `copied`.
- **API keys** — `/settings/api-keys` — Manage provider keys. State: apiKeys query.
- **Computers** — `/settings/runners` — Manage local and remote runners. State: runners query.
- **Projects** — `/settings/projects` — Add and manage projects and runners. State: projects/runners queries, `adding`.
- **Connected apps** — `/settings/mcp` — Add MCP servers or find one in the directory. State: servers query, directory search.
- **Skills** — `/settings/skills` — Manage the shared skill library. State: skills/bots queries, `importing`.
- **Browser sign-ins** — `/settings/browser` — Sites bots stay signed in to. State: browserSites/bots queries.
- **Memory** — `/settings/memory` — Edit the user's global memory. State: memory query, editor form.
- **Appearance** — `/settings/appearance` — Theme, colours, window, code and composer looks. State: appearance settings, colour editor.
- **Notifications** — `/settings/notifications` — Quiet hours, channels, delivery history. State: settings/history queries, `busy`.
- **Advanced** — `/settings/advanced` — Preferences and links to technical sections and diagnostics. State: preference toggles.
- **People** — `/settings/people` — Admin-only: list members and create invite links. State: people query, invite link state.

## States and interaction patterns

Every surface has the same eight states, reached through the same primitives. `Empty`, `EmptyIcon`, `EmptyTitle` and `EmptyDescription` in `shared/ui/empty.tsx` give the empty state its shape: icon tile, title, one line of guidance, one action; `bordered` adds the dashed settings outline. Pages compose it differently: `AllClear` in `pages/inbox/ui/inbox-page.tsx` is a calm sentence, the chat's `EmptyState` offers starter prompts, and home falls back to "Add a bot to see it here." when the roster is empty. Nothing renders a blank panel where guidance belongs.

Loading has three tiers. `Skeleton` (`shared/ui/skeleton.tsx`) is an aria-hidden placeholder whose sheen stops under reduced motion. `Spinner` is an `<output aria-label="Loading">`; `LiveStatusSpinner` is decorative and must sit beside visible status text. `Delayed` (`shared/ui/delayed.tsx`) holds loading text back 150 ms so a fast load never flashes it. `ChatPage` uses it for "Loading…", "Loading chats…". Long work uses `WorkingStatus` (a polite `<output>` with `PixelLoader`, a rotating word and an elapsed timer) and `StatusChip`/`StatusDot` with `pulse` for live work.

Errors are `role="alert"` banners with one recovery action. `ChatPage` renders a full-page alert with Retry when the bot or thread list fails; a secondary inline alert says "Could not refresh chats. Showing the last loaded list." and keeps stale data visible. The inbox collects its three sources (chats, bot updates, tracking), names the failed ones and offers Try again; when nothing is wrong the same node is `sr-only`, so screen readers hear nothing. `app/layout/app-shell.tsx` shows a global strip for bots/rooms/inbox failures. Field-level errors use `FieldErrors` (`shared/ui/form-field.tsx`) wired through `aria-invalid` and `aria-describedby`. `Provider` hosts `useAlert()` confirm and prompt dialogs, replacing `window.confirm`; destructive confirms turn the button red.

`FailedReplyNote` (`pages/chat/ui/failed-reply.tsx`) is the recovery model: it maps a failure _kind_ to one fix: a Settings link for sign-in, key or runner problems; Try again for blocked/network/rate/unknown; Continue when tools already ran, so a resend cannot repeat a side effect. It also gives a copyable reference. `UsageLimitStrip`, `ColdResumeStrip` and `QueuePanel` dock above the composer through `ComposerTray`, each with explicit buttons rather than an implicit wait. `toast` and `ToastViewport` (`shared/ui/toast.tsx`, one bottom-right Sonner viewport) handle transient confirmations; `LiveRegion` (`shared/ui/live-region.tsx`) is the generic sr-only polite announcer. `WorkingStatus`, the composer's "Recording"/"Transcribing" output, find-in-chat, notifications and the room live-turn output are the other polite regions.

Offline is expressed at the edges. Runner pickers append "(offline)" and a coloured dot; `add-project-dialog` says "X is offline. Start it, then try again." and folders/commands are disabled until it is online. Account disable closes hub, bot, room and runner sockets; work in progress finishes. On reconnect the socket pool refetches snapshots and `useBotThread` replays from its last seq. Permission is a first-class state, not an error: `ApprovalCardView` in `entities/timeline/ui/timeline-items.tsx` dispatches to tool, question, secret and handoff cards. Cards move through `open`/`allowed`/`denied`/`expired` (`CLOSED_TEXT`); open cards offer Allow, Allow for this turn, Always, Deny, Deny and stop and "Deny with note…" via `DenyNoteForm`. Blocked pop-ups, denied microphone access and unsigned engines each say where to grant access.

Thread loading is the richest path. `useBotThread` (`shared/api/bot-thread.ts`) holds `ThreadView` at `EMPTY` while `ready` is false, subscribes with `fromSeq: lastSeq.current`, folds replayed events with the same pure reducers the server uses, then applies buffered live events in seq order. A replay failure sets `gap.current`, keeps the chat live on broadcasts and surfaces `error` plus `retry`; the next replay starts whole from seq 0. Queue, limit and trail reads run under `Promise.allSettled`; a partial failure keeps the chat and shows "Chat loaded, but some details could not load." `loadEarlier`, `loadThrough` and `loadNewer` page whole turns through `history`/`historyAfter`, guarded by `pageEpoch` and an abortable `historyScope` so swapping `?thread=` retires stale work. `ChatOutline` marks `aria-busy` and dims while `loadingEarlier`.

Bookmark loading is a retry loop in `ChatPage`: a `?at=<seq>` pin first looks for `MESSAGE_ATTRIBUTE` in the live window and scrolls it into view; otherwise it finds the seq in `trailMessages` and calls `loadThrough(turnId)`. `attemptedPin`, `pinRetry` and `pinTimer` allow one 3-second retry after replay/paging settles; if the turn still will not load, "Could not open this bookmark." appears with Retry. `PinsButton`/`PinToggle` from `@/features/pinned-messages` open pins; the outline's `Peek` bookmark button carries `aria-pressed`.

Touch and focus follow shared rules. `Button` (`shared/ui/button.tsx`) gives coarse pointers a 44×44 after-pseudo hit area under `pointer-coarse`, with a 2px focus-visible ring; icon sizes still shrink on fine pointers. Row actions and composer gaps stay visible under `pointer-coarse`; `SHORTCUT` is min-h-12. Focus order runs sidebar → header → conversation → outline → composer trays → composer. Roving tabindex governs lists: `useRovingFocus`/`ROVING_ITEM` in the inbox, and `ChatOutline`'s vertical `role="toolbar"` with Arrow/Home/End, `aria-current` and focus restore after Escape. `QueueItemEditor` focuses its textarea once; dialogs and `JumpToLatest` give explicit ways back. Narrow width collapses the sidebar behind `md:hidden` triggers and `MobileTabBar`; chat padding tightens at `@min-[52rem]`, text truncates under `min-w-0`, and trays wrap.

## Accessibility

Vex treats accessibility as build rules inside the components, not a review pass. Each rule below says what the code does and how to prove it. Only one rule maps to a numeric WCAG criterion the code actually enforces: the 44 px coarse-pointer target (2.5.5, AAA, which also clears the 24 px AA floor). The theme editor exposes a "Contrast" slider, but nothing computes a luminance ratio, so no contrast SC is claimed here.

**Names and roles.** Every icon-only control carries an `aria-label`: the composer's attach, discard, stop/transcribe, record and send buttons, and the outline's "Jump to: …" marks and bookmark toggle. Decorative SVGs are `aria-hidden="true"`, so they never enter an accessible name. Form controls are named either by a real `<label htmlFor>` wired through `useId` (quiet hours, API key, people) or by an `aria-label` on the control (switches, sliders, selects). The theme picker wraps native radios in a `<fieldset>` with an `sr-only` `<legend>`. Sections use `aria-label`/`aria-labelledby`; nav links carry `aria-current="page"`. Verify with the accessibility tree or Testing Library `getByRole`. `settings-layout.test.tsx` already asserts link names and `aria-current`. Run axe and require zero name/role violations.

**Keyboard paths.** The outline rail is a vertical `role="toolbar"` with roving `tabIndex`: only the active mark is tabbable, and ArrowUp, ArrowDown, Home and End move focus while B toggles a bookmark (`aria-keyshortcuts="B"`). Closing the peek with Escape restores focus to the invoking mark. The composer sends on Enter, breaks the line on Shift+Enter, recalls history on ArrowUp in an empty field, takes a suggestion with Tab or →, stops on Escape, and cycles approval with Mod+Shift+M; focus returns to the editor after send. Verify by tabbing the whole settings and chat flow with the mouse unplugged, then checking each shortcut fires once and never when a menu has claimed the key.

**Focus indicators.** Keyboard focus is always visible: shared utilities use `focus-visible:ring-2 focus-visible:ring-ring` (pill links add `ring-inset`), and the composer CSS sets a 2 px `var(--ring)` outline with a 2 px offset. The theme radios use `peer-focus-visible:ring-2`. An override keeps the WebGL "metal" wrapper at `opacity: 1` so a stalled renderer can never hide focusable controls from the tree. Verify by tabbing in both light and dark schemes and confirming a distinct ring on every stop.

**Status cues without colour.** The palette is intentionally hue-free: no colour alone carries meaning. State is redundantly encoded in text, shape and weight: the selected theme shows a Check icon plus a bold label, a bookmark shows a dot plus "bookmarked" in the mark's name, a copied button swaps its icon and label, and failed checks pair red text with `role="alert"`. Verify by viewing a greyscale screenshot of each state and confirming the state is still readable, and by checking the accessible name differs between on/off states.

**Live regions.** Transient status uses polite regions: the composer's `<output aria-live="polite">` announces Recording/Transcribing, and the Notifications test result uses the same pattern. Errors use `role="alert"` (voice, API keys, engines, skills, people). Invalid fields set `aria-invalid` and point to their message with `aria-describedby`. The outline rail sets `aria-busy` while loading. Verify by enabling a screen reader and confirming announcements occur once, and by asserting the alert nodes exist in the DOM only on failure.

**Touch targets and touch input.** On coarse pointers every composer tool and send/stop button gets a 44 px hit area via a centred `::after`; mobile settings links use `h-11`. Interactive roles get `touch-action: manipulation`, and coarse-pointer fields are forced to 16 px so iOS cannot zoom on focus. Verify in device emulation with a coarse pointer: measure the hit box, tap without a 300 ms delay, and confirm no focus zoom.

**Reduced motion.** A global `prefers-reduced-motion: reduce` block collapses every animation, transition and scroll behaviour; components add `motion-reduce:transition-none`, and the outline skips its Gaussian tick animation and uses instant scrolling when the preference is set. Verify by emulating "reduce" and confirming jumps land immediately and no CSS transitions run.

## Motion and ambient effects

Motion in Vex is decorative and lives in three places: the ambient dot field, the CSS animation set, and the metal/orb GPU effects. The native dock and taskbar icon has its own hover-driven loop.

### Ambient dot field — `shared/ui/effects/`

`ambient-field.ts` defines the field: a grid breathing in slow radial waves, brightening and leaning toward the cursor. Two renderers paint the same frame. `createFieldGl` uses one full-canvas WebGL2 triangle, doing all work per pixel with no per-dot CPU cost. `createField2d` is the fallback, one `fillRect` per dot. `probeMinCover` detects the browser's antialiasing corner rule so both paths are pixel-identical. `createField` tries WebGL2 first, then clones the canvas for the 2D fallback, because a failed WebGL attempt consumes the element's context.

Animated properties come from time `t`: two wave phases (`t/1400` radial, `t/2300` diagonal) drive per-dot opacity, size and lean. Constants: `PITCH=8`, `DOT=2`, `PEAK_OPACITY=0.42`, `FLOOR=0.07`; cursor halo `CURSOR_R=190`, `CURSOR_LIFT=0.55`, `CURSOR_PULL=4`. `ambient-dots.tsx` sets `FRAME_MS=33` (30fps). The cursor target eases at 0.35 per frame (~80ms settle), `curActive` at 0.15. Dwell fade holds full lift about 4s, then falls to a 0.12 floor over about 11s; pointer movement re-arms it. The field is ambient, not watched motion, so 30fps is deliberate.

Interruptibility and shutdown: `STILL_QUERY` = `(prefers-reduced-motion: reduce), (max-width: 700px)`. A still match paints one static frame with no pointer response, and `onStillChange` clears any lit halo before freezing. `awake()` is false when the tab is hidden (`document.hidden`), the window is unfocused (`hasFocus()` false and `curActive <= 0.002`), the surface is still, or an `IntersectionObserver` says it is out of view. The rAF loop then stops entirely (`raf = 0`) and restarts on focus, visibility or resize. Cleanup cancels the frame, calls `renderer.dispose()` and clears listeners. GPU cost is low: one triangle per frame at 30fps, and the loop does not run when nobody can see it.

### CSS animation set — `app/styles/index.css`

One-shot and looping keyframes share two curves: `--ease-sheet` `cubic-bezier(0.32, 0.72, 0, 1)` (sidebar slide and seam fades, 300ms) and `--ease-emphasized` `cubic-bezier(0.22, 1, 0.36, 1)` (label reveals, 240ms).

- Enters: `pane-enter` 140ms ease-out animates opacity; `label-enter` 240ms animates opacity, `blur(4px)` and `translateY(3px)`.
- Loaders: `skeleton` 2s infinite linear (background-position); `pixel-on` 1.2s infinite (opacity 0.2 to 1, scale 1 to 1.25); `shimmer-text` 1.4s infinite linear (background-position).
- Spinners: `spin-stepped` 1.3s `steps(26, end)` and 2.6s `steps(52, end)`. The 20fps pace is deliberate, so many live rows share repaint frames.
- Auth: `auth-fade` 300ms ease-out, staggered 100ms by `--auth-step`; `auth-float` 4.8s ease-in-out infinite, `translateY(-5px)`, staggered `-0.8s`. The float and the blur/translate form of the enter run only under `prefers-reduced-motion: no-preference`; otherwise parts only fade in and the crew stays still.
- Route changes use View Transitions: push 320ms, pop 280ms on `--ease-sheet`, tab 160ms, tab-bar 160ms.
- A global `prefers-reduced-motion: reduce` rule collapses every animation and transition duration to 0.01ms and iteration count to 1.

### Metal and orb effects

`shared/ui/effects/metal.tsx` wraps elements in `SilverMetal`, a liquid-metal ring. `FRAME_MS = 1000/60 - 2` (about 60fps) overrides the library's default 15fps through `patches/metal-fx@2.0.11.patch` and `globalThis.vexMetalFrameMs`. `COLD_SILVER_SHIFT = 0.25` softens the channel split. `gentleBend` = `{strength: 0.45, reach: 24, maxDisp: 5, liquid: 4}`; reduced motion or `active = false` swaps in the disabled `stillBend` and sets `paused`. `pauseShared()` and `resumeShared()` hold the shared WebGL clock when the window loses focus; `FIRST_FRAME_MS = 400` lets a background ring paint once first. Because the renderer is shared and GPU-backed, only one or two hero elements per view use it.

`shared/ui/bot-avatar.tsx` renders each bot's persistent `ThinkingOrb`, with `GEOMETRY` options per family (working, searching, solving, listening, connecting, weaving, breathing, shaping). In advanced mode `MetalOrb` copies the orb into a `metal-fx` instance (`shaderScale = (1.3 * size)/64`), tinted gold through a canvas `mask`. It sets `paused` from `prefers-reduced-motion` and pauses again when an `IntersectionObserver` sees the avatar off-screen; cleanup calls `destroyInstance`. Stock or non-advanced avatars skip the GPU path.

### Native dock / taskbar icon — `main/app-icon.ts`, `main/orb-icon.ts`

`startAppIcon` sets a static light/dark icon from disk and follows OS theme notifications. Animation runs only while the pointer hovers the Dock or taskbar icon. macOS loads `dock-hover.node` via `process.dlopen`; Windows spawns `dock-hover-<arch>.exe` and reads `1`/`0` lines. `animate()` advances the `composing` orb preset by `preset.speed`, drawing at `frequency`, clamped 30 to 240 from the display refresh rate, via `setTimeout(…, 1000/frequency)`. Frames are packed into a `Float32Array` (x, y, r, white, a) for the native module; on Windows `orbIcon` rasterises them into a 128px RGBA `NativeImage` (`SIZE = 128`). Reduced motion (`systemPreferences.getAnimationSettings().prefersReducedMotion`) skips straight to the static icon. Unhover clears the timer and calls `update()`; a missing native module or denied accessibility permission degrades to the static icon. Cost is bounded to hover frames only.

## Brand, icon, and site coherence

Vex has one identity, the **orb**: a fine point cloud of hundreds of small circles whose radius and opacity grow from one pole to the other, so a sphere reads out of dots alone. The same point cloud is the face of Vector, the built-in bot. In the renderer, `VexMark` (`apps/desktop/src/renderer/shared/ui/vex-lockup.tsx`) renders it by feeding `VECTOR_ORB` from `@vex/protocol/bot-avatars` into `BotAvatar`; `BrandMark` (`apps/desktop/src/renderer/shared/ui/brand-mark.tsx`) is that orb "without its icon tile": the bare mark with no tile behind it. The UI never redraws the orb by hand.

The **wordmark** is traced outline data, not a font: `VEX_WORDMARK_PATH` in `apps/desktop/src/renderer/shared/lib/vex-wordmark.ts`. Its comment gives the reason: the letterforms are the brand, and a font fallback would silently redraw them. Coordinates live in a `0 0 2400 500` lockup space: mark 0–500, word 700–2400. `VexLockup` pairs a 36px orb with an inline `<svg viewBox="700 0 1700 500" fill="currentColor">` for sign-in and other brand surfaces, marked `aria-hidden`. The source comment says the outlines were copied verbatim from a pre-rename `vex-old-old` checkout at `apps/ui/src/shared/ui/VexLockup.tsx` and match its `apps/site/src/lockup.svg`. Those two directories are not on this branch; the path string is not hand-edited.

The favicon is the orb on a transparent field, in three files under `apps/desktop/src/renderer/public/`. `favicon.svg` is theme-aware in one file: a `<style>` sets `.orb{fill:#0a0a0a}` and flips it to `#fafafa` inside `@media (prefers-color-scheme: dark)`. `favicon-light.svg` and `favicon-dark.svg` pin those same two ink values with no media query. All three share the `3 3 58 58` viewBox and identical dot geometry. The renderer links only `/favicon.svg` (`apps/desktop/src/renderer/index.html`); the live site links `/favicon.svg?v=2`, and uses the unversioned `/favicon.svg` as its noscript hero-orb fallback and as the Organization logo in JSON-LD. Same asset, cache-busted on the site.

Native icons add a tile and follow the OS appearance. `apps/desktop/build/app-icons/vex-light.png` and `vex-dark.png` are the rounded-square, tiled icons that `startAppIcon` (`apps/desktop/src/main/app-icon.ts`) chooses from system appearance, reading `AppleInterfaceStyle` on macOS or `shouldUseDarkColorsForSystemIntegratedUI` on Windows, then calls `app.dock.setIcon` or `window.setIcon`. `scripts/build.ts` copies them into `dist/app-icons`. The live, animated taskbar icon comes from `orb-icon.ts`: a 128px rounded tile (`TILE_START` 12.5, `TILE_END` 115.5, `CORNER` 23.125) with the current orb frame drawn on top, background 250 or 10 and inverse ink. `apps/desktop/build/icon.png` is the static source that `scripts/dev.ts` turns into `electron.icns` via `sips`/`iconutil`; `apps/desktop/build/icon.icns` is the standard icon. `apps/desktop/build/vex.icon/` is the adaptive Icon Composer bundle (`icon.json` plus `Assets/mark.svg`) whose fill specializations invert mark and background per appearance, at scale 1.45 with translucency off, compiled by `xcrun actool` for macOS 26. `build/windows/dock-hover-{x64,arm64}.exe` and `entitlements.mac.plist` serve native integration, not the visual mark.

Both the site and the app shell share `og.png` (1200×630) for social cards; the site also carries a canonical URL, a Markdown alternate and JSON-LD, which the `app://vex` shell does not need.

Sharing is deliberate. The orb geometry, ink values, favicon and `og.png` are shared across app and site; the wordmark outlines are shared at source but shipped differently: the site serves `/vex-wordmark.svg` as an `<img>` while the app inlines the path. The tiled icons, `.icon` bundle and `orb-icon.ts` stay desktop-only; the site's hero orb is JS-driven, with the favicon only as a `<noscript>` fallback.

## Security and privacy design

### Threat model

The Worker is the trust root; Durable Objects hold state and the desktop app is an authenticated but untrusted client. The adversaries in scope are: another signed-in user guessing an instance id, blob key or webhook path; a leaked D1 row, R2 object or isolate snapshot; a model that echoes a secret it was never meant to see into chat, a log or a tool call; a hostile site reached by a bot's browser reaching back into private networks; a stolen session, turn token, webhook URL or runner pairing secret; and a turned-off user keeping access through an old socket or MCP grant. Defenses are layered so no single leaked value crosses every boundary. Chats are not end-to-end encrypted: the Worker and the model provider see their plaintext.

### Secrets at rest

Every credential is field-encrypted in `@vex/vault` before storage. `deriveUserKey` (packages/vault/src/user-key.ts) runs HKDF-SHA256 over the base64 `MASTER_KEY` (at least 32 bytes), salted with `userId`, to a non-extractable AES-GCM-256 key; `seal` (sealing.ts) uses a fresh 12-byte nonce and binds context as associated data. Contexts include `api_keys:anthropic`, `mcp_tokens:<serverId>`, `browser_sites:<site>` and `bot_secrets:<botId>:<name>` (packages/vault/README.md), so a row opens only in its own slot for its own user. Rotation sets `MASTER_KEY_PREVIOUS` beside a new `MASTER_KEY`; `openWithAny` opens with either key and each UserHub re-seals on start and on read, while a BotAgent re-seals a bot secret when `secret_fetch` opens it. The container holds no Vex credential other than the 30-minute turn token; CLI logins are sealed and written in per turn, and adapters start from a clean environment so a stray vendor API key cannot move a subscription off-plan.

### Secrets in logs and redaction boundaries

The redaction boundary is the event log and the browser broadcast, both in apps/api/server/durable-objects/bot-agent/events.ts. Each turn's `SecretRedactor` is seeded with every value the bot could leak: the API key, opened bot secrets, and for CLI turns the turn token plus `credentialValues` from the login file. `MIN_SECRET_LENGTH` is 8 (packages/vault/src/redact.ts); `secretVariants` covers raw, JSON-escaped, URL-encoded and base64 (standard, URL-safe, unpadded) forms, and `stream` holds back a suffix that could begin a value split across deltas. `append` redacts before storage and broadcast; only the user's own `user_msg` and `answer` stay as written. `safeLogEvent` is fail-closed: an event that cannot be made safe becomes an empty reasoning delta, so no raw value is logged. `publicCallId` substitutes random UUIDs for provider call ids, and CLI `commands` are never logged; protocol discriminators keep their shape (`redactJson`). Live broadcasts pass through `forBrowser`, which clips tool bodies over 600 characters; the full call is fetchable up to 20,000 characters. `secret_fetch` (packages/tools/src/secrets.ts) injects a secret only on an exact https origin match, overrides caller-set same-named headers, follows no redirects, caps 20 headers and a 100,000-character body, and redacts responses before the model sees them; `list_secrets` returns no values. Values are 8–4000 characters and are bound to one origin.

### Request authorization

`identify` (packages/auth/src/session.ts) resolves a Better Auth session from cookie or Bearer token and re-checks the disabled flag. Instance routing uses `parseAgentPath`/`ownsInstance` (packages/auth/src/access.ts): a user reaches only `user-hub/<userId>`, `bot-agent/<userId>:*` and `room-agent/<userId>:*`; bot and room routes also pass `UserHub.hasBot`/`hasRoom`, so an unknown id 404s instead of waking an empty agent. The API (apps/api/server/api/app.ts) applies CORS only for `BETTER_AUTH_URL`, `app://vex` and `app://kriyabot`, then csrf, versionGate and noStore before `requireUser`. Credentialed exceptions carry their own proof: `/gw/mcp` uses a `GATEWAY_SECRET` HMAC turn token (`TURN_TOKEN_TTL_MS` 30 min, packages/auth/src/turn-token.ts); `/hooks/<userId>/<botId>/<hookId>/<secret>` uses a constant-time URL secret plus optional HMAC with a 5-minute replay window; `/runner/*` uses the runner's own secret; OAuth callbacks use state. Sign-up is invite-only: `OWNER_SETUP_CODE` must be at least 32 characters and invites are 20 random bytes claimed atomically. Desktop Google sign-in uses the verifier-bound ticket described in Trust boundaries and identity.

### Browser network boundary and its limits

`checkUrl` (packages/browser/src/page-snapshot.ts) blocks private literal hosts and resolves public-looking names via Cloudflare DoH (A/AAAA, `DNS_TTL_MS` 60 s, cache 256), refusing any answer in a private range; page snapshots cap text at `PART_CHARS` 6000 and controls at `MAX_CONTROLS` 150 and mask editable text, while `safePageUrl` strips userinfo, query values and fragments. The documented limit is explicit: the checked address is not pinned, so DNS rebinding and channels outside request interception can still reach private addresses. This is not a complete network boundary.

### Disabled-account enforcement

The disabled bit in `user_limits` is checked on every `identify`, every `claimTurn` and again on incoming agent and runner messages and previously authorized MCP clients. Turning an account off closes its hub, bot, room and runner sockets; work already running may finish, but runner pairing, attachment reads, the tool gateway and webhook deliveries refuse disabled users.

### Dev-only routes

`POST /api/dev/sign-in` (apps/api/server/api/app.ts) creates and signs in the local owner. It is gated by `__VEX_LOCAL_DEV__`, which builds replace with `false`, and uses the local-only `getDevAuth` instance; its desktop button is compiled out of releases.

### Deliberately out of scope

Full SSRF isolation, end-to-end chat encryption, app-level encryption of R2 blobs, email verification (Google is trusted; invites gate the rest), vendor CLI credential internals, and platform or host security are not provided here.

## Performance and reliability

Vex bounds work at the edges (storage reads, browser replays, model spend, animation), but several stores grow without a cap.

**Paging and virtualization.** A chat never loads its whole log. `threadWindow` (`packages/chat/src/event-store.ts:245`) picks whole turns by counting back `messages` bubbles with `ORDER BY id DESC LIMIT 1 OFFSET messages-1`, and on open also reaches back to the oldest open card; older pages come from `history({ beforeTurn })`, newer ones from `threadWindowAfter` (`:293`). The opening size is `WINDOW_MESSAGES = 200` (`packages/chat/src/replay.ts:14`). The message trail is paged at `TRAIL_PAGE_SIZE = 500` (`packages/chat/src/messages.ts:9`; query at `event-store.ts:429`). `compactRecords` (`replay.ts:79`) merges text deltas, drops superseded reasoning and gauges, folds plans, and clips tool bodies via `forBrowser` at `TOOL_PREVIEW_CHARS = 600` (`replay.ts:17`); the reply cursor is the newest seq. Full tool output loads on demand, capped at `DETAIL_CHARS = 20_000` (`packages/chat/README.md:15`). The outline rail virtualizes: `TICK_SPACING = 24`, `TICK_OVERSCAN = 4`, a `maxHeight: 80%`, and only `turns.slice(start, end)` is rendered (`apps/desktop/src/renderer/features/chat-outline/ui/chat-outline.tsx:38-40, 369-373, 571, 609`); bars are memoized by content (`sameBar`, `:128`) and an `IntersectionObserver` with `rootMargin: "0px 0px -65% 0px"` (`:47`) tracks the read turn. Peek snippets are 160 chars (`.../chat-outline/model/outline.ts:22`).

**Caches and timeouts.** DNS answers in browser URL checks are cached `DNS_TTL_MS = 60_000` with `DNS_CACHE_MAX = 256` (`packages/browser/src/page-snapshot.ts:256-257`); snapshots are paged at `PART_CHARS = 6000` with `MAX_CONTROLS = 150` (`:4, :7`) so a huge page cannot flood the model. Model lists are reused six hours; models.dev is trimmed from about 6 MB to 160 KB and held 24 h in isolate memory plus Cache API (`docs/architecture.md:313`); plan usage reuses 2 minutes, engine status up to 10 minutes. Worktree setup gets `SETUP_TIMEOUT_MS = 20 * 60_000`, a 2 s SIGTERM-to-SIGKILL grace, and keeps only `MAX_SETUP_OUTPUT = 20_000` trailing characters (`packages/runner/src/worktree.ts:20-26`), all under an `AbortSignal` that kills the whole detached process group.

**Cost-sensitive paths.** Prompt growth is bounded: context compaction triggers at `COMPACT_AT = 0.8` of the window, keeps `KEEP_RECENT_MESSAGES = 6`, stops after `MAX_COMPACTION_FAILURES = 2` (`packages/chat/src/compaction.ts:11-20`), with a growth guard of `max(1024, 5% of window)`. A cold prompt of `COLD_CONTEXT_TOKENS = 100_000` idle `COLD_IDLE_MS = 70` minutes asks before resuming (`packages/chat/src/cold-cache.ts:8-11`). Per-turn budgets cap tool loops at `MAX_STEPS = 40` with nudges at 1 and 3 minutes and `toolChoice: "none"` after 5 tools (`docs/architecture.md:317`); the loop guard trips after 5 repeats. Caps recur: `DAILY_PUSH_CAP = 8` background pushes, `DESK_DAILY_CAP = 10`, `MAX_PINS = 100`, `MAX_FIX_ATTEMPTS = 3`, `WAKES_PER_HOUR = 4`, `BOT_HOPS_MAX = 6`, `MAX_BOT_TURNS` per room round. Attachment limits are 25 MiB per file, 10 files per message, 40 MB raw per turn, `mcpResultText` 12k characters, views 512 KiB. Idle sandboxes sleep after 10 minutes; the platform limit is concurrent sandboxes, not storage (`docs/architecture.md:944-954`).

**Failure isolation and cancellation.** Each Durable Object owns one slice; a bad turn ends as an `error` event with a classified, redacted message (`packages/chat/src/user-errors.ts`), and fallback tries up to 3 engines with a 30-minute `FALLBACK_COOLDOWN_MS` (`packages/chat/src/engine-fallback.ts`). Stop aborts the AI SDK signal, sends ACP `session/cancel`, or calls `turn.cancel`, then closes open cards as expired (`docs/architecture.md:627`). Steer answers within 10 s; gateway calls keep alive every 20 s and dedupe by call id. Push delivery uses a 60 s lease, 3 attempts 30 s apart, 20 s send timeout (`docs/architecture.md:754`). A failed worktree setup removes the new worktree; an upload sweep deletes nothing if any agent stays silent (`:440`). Renderer crashes reload at 0.5/2/5 s, at most 3 per 5 minutes (`:835`). Ambient effects cap load too: dots at `FRAME_MS = 33` (30 fps), WebGL one triangle per frame, and the RAF loop stops when hidden, unfocused, off-screen or narrow (`ambient-dots.tsx:7, 204-225`; `ambient-field.ts:239`).

**What has no bound.** The `events` log, `messages` projection and queued turns have no size cap; history pages forever. Bot files have no per-user storage cap (`docs/architecture.md:429`), and `commitment_commands` is never trimmed by design (`:683`). Queue depth, total background runs per user, and token spend beyond the monthly turn count are not capped. Browser `page.text` is the full `innerText` before paging, and `browser_snapshot` part count is unbounded. Concurrent sandboxes and shared egress reputation are platform-level risks, not code-enforced limits.

## Compatibility and version skew

One Worker serves desktop apps, runners and agents built at different times. The rule is narrow: accept old values at the boundary, normalise to one current shape, and keep emitting the oldest value on the wire while any peer still needs it. Nothing downstream of a schema knows an old name exists.

**Legacy origins and schemes.** The page origin moved from `app://kriyabot` to `app://vex`. The old host is served only for the hidden migration document. Deep links keep both `vex://` and `kriyabot://` declared and routed. `adoptPreviousOriginStorage` (`apps/desktop/src/main/origin-storage.ts`) copies localStorage once: a hidden window reads the legacy origin, carries only app keys (`kriyabot-`, `kriyabot:`, `vex-`, `vex:`), and renames `kriyabot-`/`kriyabot:` to `vex-`/`vex:`. It writes only keys the new origin lacks, sets `MIGRATED_MARKER` after all writes succeed, and never throws. A failed read leaves the marker unset, so the next launch retries; deleted keys stay deleted. The desktop bridge stays `window.kriyabotDesktop` with `kriyabot:*` channels; renaming them would break live pages. The reads API uses the `Origin: app://kriyabot` header to serve old desktops (below).

**Wire schemas that accept both names.** Schemas are the compatibility layer. `Bot.kind` is `enum(["bot","vector","karta"]).transform(kind => kind === "karta" ? "vector" : kind)`, so an old peer can send `karta` for the setup bot while every reader sees `vector`. `CheckpointRef` matches both `refs/kriya/…` and `refs/vex/…`; `checkpointWireRef` rewrites `refs/vex/` back to `refs/kriya/`, because older clients only accept that prefix. Runner messages use free-string `capabilities` so new flags never break an older hub, plus a numeric `protocol` (now 3, minimum 2) for hard limits.

**Avatar and kind mapping.** `BotLook` is a union of the current `OrbLook` and the older five-field face (`shape`, `color`, `trim`, `screen`, `antenna`); `BotFace` preprocesses a bare preset name into a look. `parseBotLook` reads a stored face as a preset name or JSON, and falls back to `blue-rectangle`. `orbOfLook` maps a historical face to a stable orb. Going the other way, `legacyAvatar` (in `reads.ts`) hashes the orb preset into `BOT_AVATAR_LOOKS` and returns `lookOf(...)`, so an old desktop gets all five fields it needs; a legacy look passes through unchanged. Old orbs omit `detail`, read as detail zero.

**Worktree folder split.** New chats use `<project>/.vex/worktrees/<slug>`; chats bound before the rename keep `<project>/.kriya/worktrees/<slug>`. The binding stores the absolute path. `worktreeSlugOf` accepts both directories, and `worktreeFolder` uses the legacy folder when it exists. Deriving the new path would find no `.git`, then try `git worktree add` on an already-checked-out branch and fail the turn. Branch prefixes follow the same rule: new projects get `vex/`, existing ones keep their stored prefix. Checkpoints keep the `refs/kriya/` prefix on the wire for the same reason.

**Handoff ticket lifetime.** The handoff cookies live 600 seconds (`HANDOFF_COOKIE_SECONDS`) and the KV ticket can be redeemed for 180 seconds (`HANDOFF_TOKEN_SECONDS`); the app retries ticket reads for 75 seconds for KV propagation. The mechanism is in Trust boundaries and identity. Sign-in needs the OS to open Vex links, so older clients must update.

**Older clients that must update.** A runner below `MIN_RUNNER_PROTOCOL` gets no `welcome` and no turns; `runTurn` says "update your runner" and Settings marks it "Update needed". Features newer than that are capability-gated: restore, projects, worktrees and git each require their flag, and an older runner is told to update. A restore needing a missing legacy checkpoint ref asks the user to update the runner. The desktop updates itself from GitHub Releases through `electron-updater` (checked at start and every four hours, installed on quit); a page too old to know `vex://` gets a fallback link back into sign-in. The CLI runner has no auto-update yet.

**Adding a new shim.** Name the old value and every place it appears: storage key, URL scheme, wire field, folder or ref. Accept both in the zod schema at that boundary, with a union or preprocess into one canonical type. Keep the normaliser pure and in the owning package, with a safe default for unknown input. Keep writing the old value on the wire while any peer needs it, and gate new values behind a capability or protocol bump. For stored paths and on-disk folders, read the old location when it exists and never rewrite user data. Make migrations one-shot with a completion marker, never throw, and retry on failure. Keep secrets short-lived, hashed and constant-time compared; keep the ticket until expiry for retry. Test both old and new inputs, note the end of support in `docs/architecture.md`, and delete the matching `docs/cross-cuttings.md` entry on retirement.

## Testing and evidence

Tests sit beside the code they guard. Static gates run repo-wide; runtime behavior is proven by running the real path, not by reading types. On branch `vex` at `12499b9`, `bun run check` exits 0: 804 tests pass across 18 workspaces.

### Test layers

1. Pure domain units. `bun:test` files (`src/*.test.ts`) live next to the module. They import through package exports or relative paths inside their package (`docs/architecture.md`). Largest suites: `@vex/chat` 166, `@vex/tools` 82, `@vex/engines` 41. Pure files import nothing that does I/O, so these run fast and offline.

2. Store tests on real SQLite. `@vex/test-support/sqlite-storage` exposes `sqliteStorage()` returning `{ storage, close }`: a `DurableObjectStorage` over in-memory `bun:sqlite`. `sql.exec` (with `toArray`, `one`, iteration, `rowsWritten`) and `transactionSync` work; async members and `kv` throw; foreign keys are on. Domain stores take the real storage type, so the same code runs unchanged. Dev dependency only.

3. Worker and API tests. `apps/api/server` tests cover body limits, version gating and event-log redaction. `mock.module("agents", ...)` stubs Workers-only imports before a dynamic import of the module under test.

4. Renderer tests. `apps/desktop/bunfig.toml` preloads `./src/renderer/tests/browser.ts`, a Happy DOM fixture that installs `window`, `document`, `navigator`, DOM constructors and `IS_REACT_ACT_ENVIRONMENT`, and binds window methods. Tests use real React DOM with `@testing-library/react`, not a mocked dispatcher.

5. Main-process tests. `apps/desktop/src/main/*.test.ts` cover CSP, URLs, shell env output, update notes, context menu and renderer recovery without a DOM.

6. Static gates. `oxfmt --check`, `oxlint --type-aware`, and `tsgo --noEmit` per workspace.

### Commands and working directories

Verified from `/Users/user/vex` with bun 1.4.4:

```
bun run check          # fmt:check && lint && typecheck && test; exit 0
bun run test           # bun run --filter '*' test; 804 pass, 0 fail
bun run typecheck      # bun run --filter '*' typecheck
bun run lint           # oxlint --type-aware
bun run fmt:check      # oxfmt --check
bun test packages/vault/src/redact.test.ts   # 17 pass
bun run --filter '@vex/chat' test             # 166 pass
cd packages/chat && bun test                  # package-local
cd apps/desktop && bun test src               # cwd picks up the bunfig preload
```

Renderer tests must run from `apps/desktop`. From the repo root, `bun test apps/desktop/src/renderer/shared/ui/composer.test.tsx` fails with `ReferenceError: document is not defined`; the same file from `apps/desktop` gives 6 pass.

### Static versus live verification

Types, lint and unit tests prove pure logic, reducers, policy decisions, SQL against SQLite, and the renderer's folding of events. They do not prove what needs the real runtime: Durable Object alarms and RPC across restarts, WebSocket fan-out, Hono middleware order in the Worker, D1 migrations, R2 reads, push delivery through a provider, Google sign-in handoff in a system browser, vendor CLI login flows, and the Electron shell (origin migration, deep links, CSP in a real frame). Those need `bun run dev` (Worker/Vite on :3000), `bun run desktop`, `wrangler d1 migrations apply kriyabot-core --local`, and manual sign-in and turn runs. A live claim stays unverified until one of those paths has been exercised; a description of a screenshot is not evidence. Generated files (`routeTree.gen.ts`, `worker-configuration.d.ts`) are checked as committed artifacts.

### Mutation-verified tests

A regression test counts only if it fails against the bug it names. The branch adds such coverage in `dfa380f` (`test: add redaction and replay regression coverage`) for the fixes in `abd6f5c` and later. Recipe, run and restored during this review:

```
BAK=/private/var/folders/7c/w626kwy50ds8pwsspgc457tc0000gp/T/opencode/vex-design/redact.ts.bak
cp packages/vault/src/redact.ts "$BAK"
sed -i '' 's/export const MIN_SECRET_LENGTH = 8/export const MIN_SECRET_LENGTH = 9/' packages/vault/src/redact.ts
(cd packages/vault && bun test)   # 14 pass, 3 fail - the guard caught the mutant
cp "$BAK" packages/vault/src/redact.ts
```

The restore left `git status` clean apart from `design.md` and the suite back at 17 pass. Each red/green pair is evidence the test reads behavior, not implementation.

### Mutation-tested fixes

Fixes are checked the other way: keep the regression test, remove only the fix. On a clean tree:

```
git diff <fix>^ <fix> -- <source files> | git apply -R -
cd <package> && bun test <regression file>   # must fail
git checkout -- <source files>              # restore HEAD
```

Dry-run verified: the reverse of `abd6f5c`'s `events.ts` hunk applies cleanly at HEAD. Keep test files out of the reverse so the guard stays in place. Never commit the mutant state.

### Review workflow on this branch

Work is split into small commit-sized units (fixes, then focused regression tests), and each is reviewed against the request, not against its own draft. Subagents verify in a fresh headless session; their reports are self-reports until the orchestrator re-runs the artifact. Two gates apply: code review for intent and fit, and a separate grading pass that fails any unmet acceptance criterion. Scratch briefs and plans go under `.review/` or `.perch/`, both gitignored (commit `304f042`), so review material never enters the tree. Every claim in a completion report is tied to a command above; what was not run is listed as unverified.

## Deployment and operations

### Requirements and layout

Vex needs the Workers Paid plan because Containers require it. One Cloudflare Worker (`kriyabot`, in `apps/api`) is the backend; the React UI ships inside the Electron desktop app (`apps/desktop`). All durable state lives in Durable Objects. Wrangler config is `apps/api/wrangler.jsonc`: compatibility date `2026-11-04`, flag `nodejs_compat`, custom entry `./server/entry.ts` (routes `/agents/*` to DOs, everything else to TanStack Start), observability on, source maps uploaded.

### Build and deploy commands

Use `bun`/`bunx` only. Root scripts (`package.json`): `bun run build` (`bun run --filter '*' build`), `bun run deploy` (`bun run --filter @vex/api deploy`), `bun run dev`, `bun run check`. The API's `deploy` script is `bun run build && wrangler deploy`, which runs `vite build` then Wrangler. `bun run cf-typegen` runs `wrangler types`. No `account_id` sits in wrangler.jsonc; with multiple Cloudflare accounts, set `CLOUDFLARE_ACCOUNT_ID` in `apps/api/.env` (gitignored).

### Worker and Durable Object bindings

Bindings (§15): `AI` (Workers AI, remote true), `BROWSER` (Browser Rendering), `DB` (D1), `BLOBS` (R2), `OAUTH_KV` (KV), and DO bindings `USER_HUB`, `BOT_AGENT`, `ROOM_AGENT`, `RUNNER_HUB`, `SANDBOX`. Classes: UserHub (id `userId`), BotAgent (`userId:botId`), RoomAgent (`userId:roomId`), RunnerHub (`userId`), Sandbox (`userId`, container-backed). `SANDBOX` uses `scheduling_policy: durable_object` with image built from `apps/api/sandbox/Dockerfile` (node:24-bookworm-slim; pinned Codex 0.169.0, Claude Code 2.1.325 and their ACP adapters). DO SQLite classes register through append-only migrations in wrangler.jsonc tags v1–v4 (UserHub+BotAgent, Sandbox, RunnerHub, RoomAgent). Files go to R2 under `u/<userId>/…`.

### D1, R2 and KV

D1 `kriyabot-core`: `database_id` is omitted on purpose, so Wrangler provisions it on first deploy. Migrations live in `packages/database/migrations`; apply with `bunx wrangler d1 migrations apply kriyabot-core --local` or `--remote` (scripts `db:migrate:local` / `db:migrate:remote` in `apps/api/package.json`). D1 holds identity, invites, roles, limits, monthly usage and published templates. Create the R2 bucket before first deploy: `bunx wrangler r2 bucket create kriyabot-blobs` (binding `BLOBS`). `OAUTH_KV` (no id set) holds MCP OAuth grants/clients/tokens, verifier-bound desktop sign-in tickets and connector callbacks; models.dev facts use the Cache API instead.

### Env vars and secrets

Set secrets with `wrangler secret put`; locally put them in `apps/api/.dev.vars` (copy `apps/api/.dev.vars.example`). Required: `OWNER_EMAIL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `MASTER_KEY` (32 random bytes, base64; seals every user secret via per-user HKDF), `GATEWAY_SECRET` (signs `/gw/mcp` turn tokens). `OWNER_SETUP_CODE` (at least 32 chars) is needed only for initial password sign-up. Optional: `MASTER_KEY_PREVIOUS` during rotation, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (sign-in), `GOOGLE_AGENT_CLIENT_ID`/`GOOGLE_AGENT_CLIENT_SECRET` (Gmail/Calendar connectors). The non-secret `AI_GATEWAY_ID=default` is in wrangler.jsonc. Rotation: add the old key as `MASTER_KEY_PREVIOUS` with a new `MASTER_KEY`; each UserHub re-seals on open/read; remove the old key once all users have been active.

### Desktop packaging

`bun run desktop` runs `apps/desktop/scripts/dev.ts`: builds main/preload with `--no-renderer`, starts the page Vite server on localhost:5173, downloads Electron if missing, makes a renamed "Vex Dev.app" on macOS, and defaults `VEX_URL` to `http://localhost:3000`. `scripts/build.ts` bundles `dist/main.js`, `dist/preload.cjs`, `dist/renderer/`, optional macOS native addons and app icons; `VEX_URL` bakes the production origin (legacy `KRIYABOT_URL` still read). `bun run package` runs `scripts/package.ts`: stages `dist/` plus a runtime folder of pinned ACP adapters, then electron-builder writes to `release/` (dmg+zip macOS, nsis Windows, AppImage Linux). Signing/notarizing uses `CSC_LINK`/`CSC_NAME`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`. `VEX_PUBLISH=1` with `GH_TOKEN` uploads to a draft release; `--dir` builds unpacked. Build each platform on a matching machine.

### Generated files

`apps/desktop/src/renderer/routeTree.gen.ts` is regenerated by the TanStack Router Vite plugin on `bun run desktop`/`bun run build` (commit it; the only generator). `apps/api/worker-configuration.d.ts` comes from `bun run cf-typegen`.

### Local dev and release checks

`bun install`, then `bun run dev` (Worker at localhost:3000), then `bun run desktop`. `dev.enable_containers` is false; set `VEX_CONTAINERS=1` with Docker running to test CLI engines (otherwise the dev server refuses to start). The Vite-only `/api/dev/sign-in` route is disabled in all builds; never expose the dev server publicly. `bun run check` is the gate before every commit: `fmt:check` (oxfmt) + `oxlint --type-aware` + `typecheck` (tsgo) + `bun test`; individual scripts are `bun run fmt`, `bun run lint`, `bun run typecheck`, `bun run test`.

## Decisions and deferred work

This branch is a rebrand and a hardening pass. Most choices were made so a later change can undo them with a row, an event, or a read fallback. A few cannot.

### Decisions that shaped the branch

**Rebrand with compatibility shims (two-way).** Everything a user reads says Vex; the durable identities stay Kriya. Both page origins are served, `kriyabot://` is still claimed beside `vex://`, the runner reads `~/.kriyabot/runner.json` as a fallback, `.kriya/worktrees` still resolves from a chat's stored absolute path, `karta` is accepted on the wire, `theme-boot.js` reads both theme keys, checkpoint refs accept both prefixes, webhook examples send both header families, and both branch prefixes and legacy workspace folders are honoured. The internal app name deliberately stays `Kriyabot`: Electron derives the `safeStorage` keychain entry from it, so renaming it would make sealed secrets unreadable and sign every user out. Only the visible data folder moves to Vex.

**Verifier-bound handoff (one-way for old clients).** Desktop Google sign-in uses a verifier-bound ticket; the mechanism is in Trust boundaries and identity. Stale challenges are retired, so a cancelled or timed-out handoff cannot open a browser flow. Initial owner password signup requires `OWNER_SETUP_CODE` of at least 32 characters.

**Fail-closed redaction (two-way in code, one-way in the log).** A per-turn `SecretRedactor` is seeded with API keys, opened secrets, and the CLI turn token plus login-file credentials. It redacts across streamed event boundaries and before a tool result returns to the model, covering raw, JSON-escaped, URL-encoded and base64 forms. An event that cannot be made safe becomes a placeholder, the affected card is denied, and no secret-derived marker is echoed. Losing a log line is preferred to leaking a value; once written, a redacted event cannot be restored.

**Scope of the DNS check (two-way, deliberately bounded).** The DNS check is deliberately a filter, not a complete network boundary; its mechanism and documented limit are in Security and privacy design. An injectable resolver keeps the test offline.

**Transparent favicon with a native tile (two-way).** The favicon is the orb on a transparent field: one theme-aware SVG plus pinned light and dark variants sharing the same geometry. Native icons add a rounded tile and follow OS appearance; the tile, animated taskbar icon and Icon Composer bundle stay desktop-only. A "V" mark was tried and reverted; the orb is now the settled mark, and the wordmark is traced path data, not a font.

**Two-way doors as a rule.** An engine switch is logged, not imposed; checkpoint refs are adopted, not rewritten; undo refs let a revert be undone; stored branch prefixes and theme preset ids are never renamed. Prefer reversible moves over migrations.

### One-way doors

The bundle id `dev.vex.desktop` and product name: the OS treats this as a new app, so an old install does not update into it. The Google handoff raises a client floor: older desktops must update. Redacted log content and the chosen wordmark/mark need new art or cannot be recovered, not a row insert.

### Deferred work and where it lives

The ledger is `docs/cross-cuttings.md`, grouped by area and referenced by name, not number. Delete an entry in the change that completes it; move anything over a few lines of design into `docs/architecture.md` §14 Extension points.

Open items: room reactions, Codex subagent steps and a bot self-edit notice (shipped follow-ups); cloud sandbox approval mode, smaller instance, egress allowlist, SSH runner install and multiple accounts per engine (engines); a fast path for sub-second answers, codex tools that bypass our cards in the cloud sandbox, and one operations registry for Vector, MCP and browser calls; conditional and model-judged approvals, read-only consultation, vault form fill; turn trace, short-lived helpers and delegated plans; room task tree, rule-first routing and room memory; pipelines and Desk feedback; `connect_app`, more connectors, media and web tools, MCP Apps with `ui://` resources and bot-built apps; site-tied and semantic recall, hash-locked skills, fleet tools and imports. Large items (chat platform bridges, voice, meetings, the user's own computer, cloud projects) and parked Email live in the same file. Mobile approvals and the installable phone layout shipped, so that entry was removed.

`docs/architecture.md` carries smaller "Not yet" markers: Cursor and Gemini CLIs, per-tool allowlists, large tool output to R2, Email Routing, view self-screenshot, reply blocks in rooms and a lazy tool catalog. Screenshots in `docs/screenshots` still show the old mark and need a re-shoot from a running build.

## Extending Vex

Every extension follows the rules in Design principles and Domain model and vocabulary: domain logic lives in a `packages/<domain>` package with one subpath export per file, and `apps/api/server/` stays thin. Update the package `README.md` export table and `docs/architecture.md` in the same change. Check `docs/cross-cuttings.md` for a deferred entry naming the area you touch, and delete it when the work is done.

### Add a Durable Object

- Add the class at `apps/api/server/durable-objects/<name>.ts`. Load rows, call package functions, append and persist; keep it thin.
- Define its SQLite schema as an append-only DDL list in `packages/database/src/<name>.ts`, export the migration array and row types, and apply them in `onStart` with `@vex/database/durable-migrations`.
- Register the binding and class in `apps/api/wrangler.jsonc` (`durable_objects.bindings` plus a `migrations` tag with `new_sqlite_classes`), then regenerate `apps/api/worker-configuration.d.ts` with `bun run cf-typegen`.
- Guard access with a `parse*Path` / `ownsInstance` rule in `@vex/auth/access` and a check in `server/entry.ts` or `requireUser`.
- Add the subpath and README row in `packages/database/README.md`; update the ownership table and §15 bindings in `docs/architecture.md`.

### Add a D1 table

- Load the `d1-drizzle-schema` skill first. Add the table to `packages/database/src/d1/<domain>.ts` as a Drizzle schema with `snake_case` columns.
- Generate the migration with `bun run migrations:generate --name <what-changed>` in `packages/database`; apply with `bun run db:migrate:local`, then `bun run db:migrate:remote` on deploy. Regenerate `d1/auth.ts` only if Better Auth fields changed.
- Update the `@vex/database` README export row and the D1 schema summary in `docs/architecture.md` §3.

### Add an engine

- API provider: add an `EngineProfile` to `ENGINES` in `packages/engines/src/catalog.ts` (`protocol: ai-sdk`), wire model lists in `model-catalogs` / `model-lists` and the driver in `run-engine`, and keep its key sealed in UserHub. CLI engine: add an `engine_profiles` row, an ACP launch profile in `acp-profiles`, and the binary in `apps/api/sandbox/Dockerfile`.
- Add or edit zod events in `@vex/protocol/engine-event`; export new subpaths in `packages/engines/README.md` and `packages/protocol/README.md`.
- Update fallback, `plan-usage` and `model-facts` `FACT_SOURCES` mapping where relevant; document in `docs/architecture.md` §4 and §14.

### Add a tool

- Put the zod input and `ToolDef` in a pure `@vex/tools/<name>` subpath and the dispatch in effectful `builtin-tools`; name a rule key and set `defaultMode`.
- New stored data needs a row type in `@vex/database` (DO) or D1; new socket frames go in `@vex/protocol/bot-socket` / `tool-catalog`.
- Register the tool in `@vex/tools/builtin-catalog` and add a timeline renderer under `entities/timeline` if it appears in chat.
- Update `packages/tools/README.md`, `packages/protocol/README.md`, and `docs/architecture.md` §7.

### Add an MCP connector

- Add a directory entry in `@vex/tools/mcp-directory` (`FEATURED_MCP_SERVERS`), or a native connector in `@vex/tools/native-connectors` plus its tools in `native-tools`.
- For OAuth, add callback paths in `mcp-oauth-clients`, grants via UserHub `mcp_grants`, and sealed tokens through `mcp-oauth-provider`; tokens never leave the hub.
- Honor `bot_mcp_servers` / `bot_mcp_tools_off` and the `mcp:<server>` rule key. Update the READMEs and `docs/architecture.md` §5 and §7.

### Add a route or screen

- Screen: add a `pages/<area>` slice (`model/`, `ui/`, `index.ts`) and a TanStack Router file under `routes/_authed/`; load the `feature-sliced-design` skill.
- Data: add a `GET /api/v1/*` read in `server/api/reads.ts` with a key factory under `shared/api`; route writes through `HubProvider` invalidations and `useActionMutation`.
- Update `docs/architecture.md` §15, frontend state ownership.

### Add a skill

- Agent skills: author `SKILL.md` in `.agents/skills/`, symlink into `.claude/skills/`, and pin vendored sources in `skills-lock.json` (project-owned skills such as `code-conventions` are not pinned).
- In-app skills: use `@vex/skills` (`skill-md`, `skill-bundle`, `bundled-skills`) and UserHub `skills`, `bot_skills` and `skill_files`; update that README and `docs/architecture.md` §6.

### Add a trigger or routine

- Routine: pure schedule logic in `@vex/routines/schedule` / `cron`, rows in `routine-store`, tool defs in `routine-tools`, and the BotAgent alarm in `server/durable-objects/bot-agent/routines.ts`.
- Webhook: pure helpers in `@vex/triggers` (presets, signatures, filters), rows in `webhook-store`, and the `/hooks` entry in `server/entry.ts`. Every trigger becomes a normal background turn with an idempotency key.
- Update the `packages/triggers` and `packages/routines` READMEs and `docs/architecture.md` §11.

### Add a design token

- Define the CSS variable in `apps/desktop/src/renderer/app/styles/index.css`; derive it in `shared/lib/theme-tokens.ts` and any preset in `shared/lib/theme-presets.ts`.
- Keep `theme-tokens.test.ts` in step, and document the token in `docs/architecture.md` §15 when it changes the design system.

## Glossary

- **BotAgent** — Durable Object (`userId:botId`) owning one bot's event log, projections, threads, rules, routines and memory.
- **UserHub** — Durable Object (`userId`) owning the bot roster, sealed keys, MCP connections and shared memory, but no chat history.
- **RoomAgent** — Durable Object (`userId:roomId`) holding a room's message log; each member bot answers in its own BotAgent.
- **RunnerHub** — Durable Object (`userId`) tracking a user's paired local runners and live sockets, but not their files or logins.
- **Sandbox** — Durable Object (`userId`) driving a per-user Cloudflare container where vendor CLIs run over ACP.
- **Durable Object (DO)** — A stateful Cloudflare isolate with SQLite storage; each piece of state has exactly one DO owner.
- **Worker (`kriyabot`)** — The single Cloudflare Worker hosting the Hono API, MCP server and Durable Object classes.
- **D1 (`kriyabot-core`)** — SQL database for identity, invites, roles, limits and monthly usage, never bot data.
- **R2 (`kriyabot-blobs`)** — Blob store for attachments, bot files and cached conversions under `u/<userId>/…`.
- **thread** — One chat of a bot, a `threads` row whose id travels as the URL's `?thread=` parameter.
- **turn** — One unit of bot work, a `turns` row from `started_at` to `ended_at`, driven by one user message.
- **event** — An append-only record in `events`, typed `user_msg`, `answer`, `note`, `engine_switch` or a logged `EngineEvent`.
- **seq** — The per-thread position of an event, used as the resume point when a client reconnects to a stream.
- **projection** — A rebuildable table such as `messages` or `cards`, derived from `events` by `reduce(projections, event)`.
- **replay** — Re-feeding stored events through the same `reduce` to resume a stream from a `seq`, with no snapshot message.
- **card** — The single approval type for a call that asks the user; opened by `approval`, settled by `answer`.
- **approval mode** — A per-chat `ask` / `edits` / `full` setting applied after rules to calls that would ask.
- **rule** — A `rules` row mapping an `actionClass` to `allow`, `ask` or `block`, applied by `decide()` to each call.
- **routine** — A row of name, prompt and `RoutineSchedule` that runs a bot on a schedule, paused or enabled.
- **trigger** — A webhook under `@vex/triggers`, keyed by its URL secret, that wakes a chat with a signed external delivery.
- **skill** — A `SKILL.md` in the UserHub library, given to all or chosen bots and loaded with `skill_read`.
- **engine profile** — A row in `@vex/engines/catalog` (`ENGINES`) whose `protocol` is `acp` or `ai-sdk`, selecting the driver.
- **Engine** — The shared interface (`models`, `auth`, `turn`, `interrupt`, `answer`) implemented by every API and CLI engine.
- **ACP** — The Agent Client Protocol, JSON-RPC over the CLI's stdin/stdout, used to drive unmodified vendor CLIs.
- **MCP** — The Model Context Protocol; Vex is an MCP client in UserHub and an MCP server at `/mcp`.
- **`/gw/mcp`** — The single tool surface that verifies a turn token, applies `decide()` and dispatches built-in or MCP tools.
- **inbox** — Triage data derived per bot from open cards, limits, paused routines, working turns and unread replies.
- **desk** — Findings posted with `desk_post` as cards (title, why, sources, actions) shown in the Inbox.
- **commitment** — A UserHub-owned obligation with a current snapshot, revision history, responsible bot and optional checks.
- **checkpoint** — A git capture of a bot's working folder into a shadow repo (`.checkpoints`), used to derive `changes` and revert files.
- **orb** — A bot avatar identity (`OrbLook`: family, pattern, variant, finish) allocated against all saved identities.
- **Vector** — The built-in setup bot with durable kind `vector` (formerly `karta`), a reserved orb and its own Home row.
- **kriya legacy names** — Pre-rebrand identifiers kept for compatibility: Worker `kriyabot`, `refs/kriya/*`, `kriya://` and `app://kriyabot`.
- **handoff ticket** — Random KV key pairing a one-time sign-in token with the desktop app in the `vex://signed-in` link.
- **verifier** — The app-held secret whose hash is stored with a handoff ticket and shown to redeem it; also OAuth `code_verifier`.
- **stash** — Draft text saved with ⌘S (`useDraftStash`, `vex-stash:<userId>`) and cleared from the composer until restored.
- **second opinion** — A consultation in one chat where a guest bot or another engine answers in rounds, up to `MAX_OPINION_ROUNDS`.
- **project** — A folder on a runner, often a git repo, where CLI bots work via `bots.runner_id` or a chat binding.
