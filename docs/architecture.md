# Kriyabot architecture

The target design; most of it is built, and sections say **Not yet** where it is not. When code diverges from this file, update this file in the same change.

## 1. Shape

Kriyabot is a roster of AI bots you chat with. Each bot has its own role, memory, model, rules, routines and tools. The UI ships inside the desktop app (Electron, `apps/desktop`); one Cloudflare Worker (`apps/api`) is the backend. Durable Objects hold all state. Subscription agents (Codex and Claude Code; Cursor later) run as unmodified vendor CLIs inside a per-user Cloudflare Sandbox.

```
Desktop app (Electron: React UI at app://kriyabot, local runner)
   │  HTTPS (/api, proxied with the session) + WebSocket (agents)
   ▼
Worker `kriyabot`  (Hono API + custom server entry; a few server pages)
   ├─ Better Auth  ─► D1 `kriyabot-core`   users, sessions, invites, roles, limits, usage
   ├─ UserHub DO   (id = userId)            config, keys, MCP client, sealed CLI logins
   ├─ BotAgent DO  (id = userId:botId)      event log, projections, rules, routines, memory
   ├─ RoomAgent DO (id = userId:roomId)     a room's shared log
   ├─ RunnerHub DO (id = userId)            the user's paired local runners
   ├─ Sandbox      (id = userId)            container: vendor CLIs over ACP + /workspace
   ├─ AI Gateway   ─► Workers AI · Anthropic · OpenAI · OpenRouter
   ├─ R2 `kriyabot-blobs`                   attachments, bot files, cached conversions
   └─ Email Routing (not yet)
```

**Ownership.** Each piece of state has exactly one owner:

| Owner          | Owns                                                                                                                                                                                                                    | Holds none of                                    |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| D1             | identity, invites, roles, limits, monthly usage                                                                                                                                                                         | bot data                                         |
| UserHub        | bots roster, model lists, sealed API keys and CLI logins, MCP connections and tokens, tool catalog, shared memory, commitments and their history, Desk cards, the notification outbox, saved browser sign-ins, projects | chat history                                     |
| BotAgent       | one bot's event log, projections, threads, rules, routines, memory, secrets                                                                                                                                             | MCP tokens, API keys                             |
| Sandbox/runner | live CLI processes, files on disk, cached CLI logins                                                                                                                                                                    | durable truth: the DO is the source of truth     |
| RoomAgent      | one room's message log                                                                                                                                                                                                  | bot chats (each bot answers in its own BotAgent) |
| RunnerHub      | paired runners and their live sockets                                                                                                                                                                                   | files, CLI logins                                |
| R2             | files (uploads, bot files, cached conversions), under `u/<userId>/…`                                                                                                                                                    | anything queried                                 |

## 2. Data-oriented core

The schema is the source of truth. Code transforms rows into rows.

- **Event log.** Every turn writes `EngineEvent`s to the bot's append-only `events` table. Messages, cards and usage are **projections**, rebuilt by `reduce(projections, event)`.
  - A client resumes a stream by sending its last `seq` (`subscribe` in `@kriyabot/protocol/bot-socket`). The client runs the same `reduce` over the replayed events, so there is no separate snapshot message.
  - **Long chats.** Opening a chat (`fromSeq` 0) replays only its latest whole turns, about `WINDOW_MESSAGES` (200) bubbles, reaching back to any turn with an open card (`threadWindow`, index `events(thread_id, turn_id)`); "Load earlier" calls `history({ beforeTurn })` for the turns before, a window at a time, and the browser folds them in front. Events of turns older than the oldest shown are skipped.
  - Replays are compacted for the browser (`compactRecords` in `@kriyabot/chat/replay`): each run of `text` deltas becomes one record at its first seq, reasoning before the last text is dropped, only the newest `context`/`usage` gauge stays, and a turn's plans fold into one. Folding the result gives the same bubbles, cards, chips, plans and timings; the reply's `cursor` (newest seq covered) is the next resume point.
  - Tool bodies reach the browser as previews: a `tool_start` input or `tool_end` output over 600 characters is cut and the record marked `clipped` (`forBrowser`, live broadcasts too). Opening its chip fetches the whole (capped at 20k characters) with the `toolCall({ threadId, turnId, callId })` callable. The stored log is unchanged.
  - Replaying a turn reproduces it exactly.
  - Swapping engines never changes the projections.
- **Behavior as data.** Engine profiles, tools, rules and routines are rows. Adding one means inserting a row.
  - Engines are rows in code (`ENGINES` in `@kriyabot/engines/catalog`); drivers dispatch on their `protocol`: `acp` or `ai-sdk`.
- **Pure logic, effects at the edges.**
  - Each domain is a package (§15). Inside it, pure functions and effectful code (network, container, MCP, R2, push) live in separate files; a pure file imports nothing effectful.
  - DO classes stay thin: load rows, call the pure functions, append and persist.
- **Hot/cold split.**
  - Rows are small and fixed-shape.
  - Files go to R2 and rows keep their refs (§6 Attachments). Tool output the model sees is cut at 12k characters (`mcpResultText`); browsers get 600-character previews (`forBrowser`). **Not yet:** moving large tool output itself to R2.
- **Keys.** Integer or ULID ids, with a per-bot `seq`. `events.payload` holds the JSON event; other JSON columns are small typed values (attachment refs, snapshots).

**Pure functions** (home package in brackets):

```ts
reduce(messages: ChatMessage[], record: EventRecord): ChatMessage[]    // [chat/messages]
buildContext(bot: BotPersona, history: ChatMessage[], now: Date, opts): TurnInput  // [chat/context]
decide(rules: Map<string, RuleMode>, tool: ToolDef, ctx: DecideContext): RuleMode  // [rules/decide]
mcpResultText(result: unknown, limit = 12_000): ToolResultText          // [tools/mcp-results] cut with a note
isRunaway(earlier: string[], fingerprint: string, limit = 5): boolean    // [tools/loop-guard]; isCycling too
nextRunAt(schedule: RoutineSchedule, timezone: string, after: number): number | null  // [routines/schedule]
acpLaunch(engineId: string, creds: AcpCredentials, stateDir?): AcpLaunch  // [engines/acp-profiles]
parseAgentPath(pathname: string): AgentTarget | null                    // [auth/access]
ownsInstance(userId: string, target: AgentTarget): boolean              // [auth/access]
```

## 3. Schema

The source of truth is `@kriyabot/database` (`packages/database/README.md`). The blocks below are a summary of the main tables (some columns left out); DO tables change through append-only migrations.

### D1 `kriyabot-core`

```sql
-- Better Auth tables: user, session, account, verification
CREATE TABLE invites (code TEXT PRIMARY KEY, email TEXT, created_by TEXT, used_at INT);
CREATE TABLE user_roles (user_id TEXT PRIMARY KEY, role TEXT CHECK(role IN ('owner','admin','member')));
CREATE TABLE user_limits (user_id TEXT PRIMARY KEY, turns_per_month INT, disabled INT DEFAULT 0);
CREATE TABLE usage_months (user_id TEXT, month TEXT, turns INT, input_tokens INT, output_tokens INT,
  PRIMARY KEY(user_id, month));  -- month is UTC `YYYY-MM`
-- templates users published for everyone on this instance (built-ins live in code)
CREATE TABLE bot_templates (id TEXT PRIMARY KEY, creator_user_id TEXT, creator_name TEXT, source_bot_id INT,
  name TEXT, category TEXT, template TEXT, created_at INT, updated_at INT, UNIQUE(creator_user_id, source_bot_id));
```

### UserHub

```sql
CREATE TABLE bots (id INTEGER PRIMARY KEY, name TEXT, role TEXT, avatar TEXT, engine_id TEXT, model TEXT,
  created_at INT,
  kind TEXT DEFAULT 'bot',  -- 'karta' for the built-in setup bot
  runner_id TEXT,  -- set: CLI turns run on that local runner (§9)
  starter_prompts TEXT,  -- JSON string[], up to 3 example first messages (set by templates)
  background_model TEXT,  -- same engine, for routines, check-ins, webhooks and checks; NULL: model
  background_mcp INT DEFAULT 1,  -- 0: background turns get no MCP tools ("Use connected apps in background")
  pinned INT DEFAULT 0, hidden INT DEFAULT 0,  -- sidebar roster (§Inbox, Sidebar roster); not for Karta
  muted INT DEFAULT 0,  -- 1: no update notices from the bot (approvals still notify); Inbox still shows them
  paused INT DEFAULT 0,  -- 1: background work skipped, each run logged "The bot was paused." (§11 Pause a bot)
  section TEXT,  -- sidebar section name; NULL: the main Bots list
  fallbacks TEXT DEFAULT '[]');  -- JSON [{engineId, model}], ≤3, tried in order (§4 Fallback)
-- engines are code (`ENGINES` in @kriyabot/engines/catalog); a CLI login is sealed in api_keys
-- as `codex-auth` / `claude-auth`; MCP servers live in the agents SDK's own tables
CREATE TABLE api_keys (provider TEXT PRIMARY KEY, ciphertext BLOB, iv BLOB, last4 TEXT, added_at INT);
CREATE TABLE model_lists (engine_id TEXT PRIMARY KEY, models TEXT, fetched_at INT);
CREATE TABLE bot_mcp_servers (bot_id INT, server_id TEXT, PRIMARY KEY(bot_id, server_id));
CREATE TABLE bot_mcp_tools_off (bot_id INT, server_id TEXT, tool_name TEXT,
  PRIMARY KEY(bot_id, server_id, tool_name));
  -- tool rows are derived per turn (§7); an MCP tool's effect: readOnlyHint / destructiveHint when
  -- present; with neither, a read verb first (after the server's name) and no change word anywhere
  -- reads as 'read' (`guessesReadOnly`), else 'write'
CREATE TABLE native_connectors (id TEXT PRIMARY KEY, name TEXT, connector TEXT, created_at INT);
CREATE TABLE mcp_grants (server_id TEXT PRIMARY KEY, issuer TEXT, nonce TEXT, code_verifier TEXT,
  started_at INT, auth_url TEXT, ciphertext BLOB, iv BLOB, expires_at INT);  -- §6 Connect an MCP server
CREATE TABLE user_memory (path TEXT PRIMARY KEY, body TEXT, updated_at INT);  -- USER.md
CREATE TABLE skills (id INTEGER PRIMARY KEY, name TEXT UNIQUE, description TEXT, body TEXT, source TEXT,
  global INT DEFAULT 0, version TEXT, digest TEXT, created_at INT, updated_at INT);
CREATE TABLE bot_skills (bot_id INT, skill_id INT, PRIMARY KEY(bot_id, skill_id));
CREATE TABLE skill_files (skill_id INT, path TEXT, content TEXT, PRIMARY KEY(skill_id, path));
CREATE TABLE rooms (id INTEGER PRIMARY KEY, name TEXT, created_at INT);
CREATE TABLE room_members (room_id INT, bot_id INT, position INT, PRIMARY KEY(room_id, bot_id));
-- Projects (§9 Projects): a folder on one of the user's runners that CLI bots work in.
CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, runner_id TEXT, path TEXT,  -- absolute, on the runner
  default_branch TEXT,  -- checked out when added; NULL: not a git repository
  setup_command TEXT, branch_prefix TEXT DEFAULT 'kriya/', bot_ids TEXT, engine_ids TEXT,  -- JSON; NULL: all
  pinned INT DEFAULT 0, archived INT DEFAULT 0, created_at INT, UNIQUE(runner_id, path));
CREATE TABLE inbox_threads (bot_id INT, thread_id INT, pinned_at INT, snoozed_at INT, snoozed_until INT,
  done_at INT, PRIMARY KEY(bot_id, thread_id));  -- §Inbox Lifecycle
-- Saved browser sign-ins (§7 Browser): one sealed BrowserProfile per site, AAD `browser_sites:<site>`.
CREATE TABLE browser_sites (site TEXT PRIMARY KEY, ciphertext BLOB, iv BLOB, saved_by_bot INT,
  saved_at INT, refreshed_at INT);
CREATE TABLE bot_browser_sites (bot_id INT, site TEXT, PRIMARY KEY(bot_id, site));
-- Desk cards (§7 Desk): a bot's finding with why, sources (JSON) and actions (JSON).
CREATE TABLE desk_cards (id TEXT PRIMARY KEY, bot_id INT, thread_id INT, turn_id INT, title TEXT,
  why TEXT, found TEXT, sources TEXT, actions TEXT, status TEXT, snooze_until INT, created_at INT,
  closed_at INT, acted_action_id TEXT, acted_turn_id INT);  -- indexes (status, created_at), (bot_id, created_at)
-- Commitments: current snapshot + filter columns; history is snapshot-sourced (§7 Commitments).
CREATE TABLE commitments (id TEXT PRIMARY KEY, bot_id INT, status TEXT, waiting_on TEXT,
  updated_at INT, snapshot TEXT);  -- indexes (status, updated_at), (bot_id, status, updated_at)
CREATE TABLE commitment_events (seq INTEGER PRIMARY KEY, commitment_id TEXT, at INT, actor TEXT,
  action TEXT, changes TEXT, command_key TEXT UNIQUE, snapshot TEXT);  -- newest 100 per commitment
-- A bot tool call's result per command key; never trimmed, so replays survive history trimming.
CREATE TABLE commitment_commands (command_key TEXT PRIMARY KEY, commitment_id TEXT, snapshot TEXT,
  created_at INT);
-- Commitment checks: one per run, leased while running; at most one running per commitment.
CREATE TABLE commitment_checks (id TEXT PRIMARY KEY, commitment_id TEXT, bot_id INT, revision INT,
  state TEXT, started_at INT, lease_until INT, finished_at INT, outcome TEXT, note TEXT,
  evidence TEXT, thread_id INT);
-- Notification outbox (§8): one logical event, one delivery row per browser endpoint.
CREATE TABLE notification_events (id TEXT PRIMARY KEY, notice TEXT, version INT, decision TEXT,
  created_at INT, expires_at INT);  -- index (created_at) for the daily prune
CREATE TABLE notification_deliveries (event_id TEXT, endpoint TEXT, status TEXT, attempts INT,
  next_at INT, PRIMARY KEY(event_id, endpoint));  -- index (status, next_at)
CREATE TABLE notification_settings (id INTEGER PRIMARY KEY CHECK(id = 1), timezone TEXT,
  quiet_hours TEXT);  -- the user's alert policy (§8 Quiet hours)
-- Engines a turn failed on lately (§4 Fallback); every bot skips one until `until`.
CREATE TABLE engine_failures (engine_id TEXT, model TEXT, reason TEXT, at INT, until INT,
  PRIMARY KEY(engine_id, model));  -- reason: limit | credits | signin | provider
```

### BotAgent

```sql
CREATE TABLE threads (id INTEGER PRIMARY KEY, title TEXT, title_source TEXT, created_at INT,
  archived INT DEFAULT 0, resume_cursor TEXT, persona_hash TEXT,
  resume_engine TEXT,  -- the engine whose CLI session resume_cursor is; NULL: older chats
  approval_mode TEXT DEFAULT 'ask' CHECK(approval_mode IN ('ask','edits','full')),  -- §8
  project_id INT, environment TEXT CHECK(environment IN ('checkout','worktree')),  -- §9 Projects;
  worktree_path TEXT, branch TEXT);  -- set before the chat's first message, fixed after
-- one row per turn; a row with ended_at NULL means the thread is busy
CREATE TABLE turns (id INTEGER PRIMARY KEY, thread_id INT, started_at INT, ended_at INT,
  outcome TEXT CHECK(outcome IN ('done','error','interrupted')));
CREATE TABLE events (seq INTEGER PRIMARY KEY, thread_id INT, turn_id INT, at INT, type TEXT,
  client_id TEXT, payload TEXT);
CREATE INDEX events_thread_seq ON events(thread_id, seq);
CREATE INDEX events_thread_turn ON events(thread_id, turn_id);  -- chat windows and history pages by turn
CREATE UNIQUE INDEX events_client_id ON events(client_id) WHERE client_id IS NOT NULL;  -- send idempotency

-- projections (rebuildable from events)
CREATE TABLE messages (id INTEGER PRIMARY KEY, thread_id INT, turn_id INT, role TEXT, text TEXT,
  status TEXT CHECK(status IN ('streaming','done','error')), first_seq INT, last_seq INT,
  attachments TEXT,
  speaker TEXT);  -- JSON MessageSpeaker: a second opinion's guest answer or conclusions (§7)
CREATE TABLE cards (id TEXT PRIMARY KEY, thread_id INT, turn_id INT, action TEXT, detail TEXT,
  state TEXT CHECK(state IN ('open','allowed','denied','expired')), opened_seq INT, closed_seq INT);

-- config as data
CREATE TABLE rules (action_class TEXT PRIMARY KEY, mode TEXT CHECK(mode IN ('allow','ask','block')),
  updated_at INT);
CREATE TABLE routines (id INTEGER PRIMARY KEY, name TEXT, prompt TEXT, schedule TEXT, timezone TEXT,
  paused INT, thread_id INT, next_at INT, watch TEXT, check_in INT, missed TEXT, on_limit TEXT,
  run_client_id TEXT, …);  -- §11
CREATE TABLE routine_runs (id INTEGER PRIMARY KEY, routine_id INT, at INT, outcome TEXT, note TEXT);
CREATE TABLE memory (path TEXT PRIMARY KEY, body TEXT, rev INT, updated_at INT);  -- MEMORY.md, notes
CREATE TABLE memory_revisions (id INTEGER PRIMARY KEY, path TEXT, revision INT, body TEXT, at INT,
  actor TEXT, source TEXT, restored_from INT, UNIQUE(path, revision));  -- also in UserHub (USER.md)
CREATE TABLE secrets (name TEXT PRIMARY KEY, origin TEXT, placement TEXT,  -- JSON: header+template or query param
  purpose TEXT, ciphertext BLOB, iv BLOB, created_at INT, updated_at INT);
CREATE TABLE commitment_threads (commitment_id TEXT PRIMARY KEY, thread_id INT);  -- a check's chat
CREATE TABLE commitment_turns (check_id TEXT PRIMARY KEY, commitment_id TEXT, thread_id INT,
  report TEXT);  -- each check's commitment_report
CREATE TABLE pins (seq INTEGER PRIMARY KEY, thread_id INT, role TEXT, excerpt TEXT,
  by TEXT CHECK(by IN ('user','bot')), at INT);  -- pinned messages across the bot's chats
-- side chats (`/btw`, §6 Chats): a fork of parent_thread_id; its own messages start after forked_seq
CREATE TABLE side_chats (thread_id INTEGER PRIMARY KEY, parent_thread_id INT, request_id TEXT UNIQUE,
  forked_seq INT, brought_back_seq INT, created_at INT);
-- also: queued, usage_limits, thread_seen, room_threads, screenshots, webhooks, webhook_deliveries,
-- reported, background_pushes, memory_staged, memory_fts, memory_review, thread_compaction,
CREATE TABLE second_opinions (id INTEGER PRIMARY KEY, thread_id INT, guest TEXT, guest_engine TEXT,
  guest_model TEXT, question TEXT, phase TEXT, round INT, attempt INT, failed TEXT, reply TEXT,
  seen_seq INT, created_at INT, closed_at INT);  -- host side of a second opinion (§7)
-- branches, delegations, bot_requests (packages/database/README.md)
```

RunnerHub keeps `runners` (id, name, secret hash, version, protocol, capabilities, last seen) and one-time `pair_codes` (§9 Local runner). The RoomAgent keeps `messages` (§9 Rooms).

`events.type` is one of `user_msg`, `answer`, `note` (`@kriyabot/protocol/event-log`; a side chat's brought-back note), `engine_switch` (§4 Fallback) or a logged engine event: `text`, `reasoning`, `tool_start`, `subagent`, `tool_end`, `approval`, `question`, `usage`, `plan`, `context`, `changes`, `done` or `error` (`LoggedEngineEvent`; `commands` is never logged).

## 4. Engines

One interface covers two families:

```ts
interface Engine {
  id: string
  kind: "api" | "cli"
  models(): Promise<ModelInfo[]>
  auth: { status(): Promise<AuthState>; start(): Promise<AuthPrompt>; signOut(): Promise<void> }
  turn(input: TurnInput, emit: (e: EngineEvent) => void): Promise<TurnResult>
  interrupt(threadId: string): Promise<void>
  answer(requestId: string, decision: Decision): Promise<void>
}

// zod schemas in @kriyabot/protocol/engine-event; `type` values double as event-log types
type EngineEvent =
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  | {
      type: "tool_start"
      callId: string
      name: string
      input: unknown
      kind?
      diffs?
      parentCallId?
    }
  | { type: "subagent"; callId: string; task: string } // a CLI call started a subagent
  | {
      type: "tool_end"
      callId: string
      output: unknown
      ok: boolean
      files?
      view?
      diffs?
      blocks?
      replies?
      skill?
      reaction?
      roleChange?
    } // what the call made, shown in the chat (§6, §7)
  | {
      type: "approval"
      cardId: string
      action: string
      detail: string
      input?
      preview?
      allowedBefore?
      parentCallId?
    }
  | { type: "question"; cardId: string; text: string; options?: string[] }
  | {
      type: "usage"
      inputTokens: number
      outputTokens: number
      costMicros?: number
      contextTokens?: number
    }
  | { type: "plan"; entries: PlanEntry[] } // §7 Plans and context
  | { type: "context"; used: number; size: number }
  | { type: "changes"; files; patch; chatFiles; chatPatch; truncated?; turnRef? } // §7 Checkpoints
  | { type: "done"; resumeCursor?: string }
  | { type: "error"; message: string }
  | { type: "commands"; commands: CliCommand[] } // a CLI's slash commands; never logged
```

### API engines

- They run inside the BotAgent through AI SDK `streamText`, with the model from `createAI` (`agents/models/ai-sdk`). Every call goes through AI Gateway.
- **Providers** (engine rows in `@kriyabot/engines/catalog`):
  - Workers AI, the zero-setup default.
  - Bring-your-own keys: Anthropic, OpenAI, Google AI, OpenRouter. The vendor's `@ai-sdk/*` model is built with the user's key and sent with `vendorKey: "request"`, so the user's provider account pays.
- **Keys:** sealed in the UserHub (§12). The BotAgent asks `UserHub.getApiKey` over DO RPC per turn; the key never enters the log.
- **Background model:** a bot may name a second model of its engine (`bots.background_model`, Bot settings → Engine). Background turns (routines, check-ins, webhooks, bot-to-bot, commitment checks) run on it; chats keep `model`. Switching engine drops it.
- **Models:** pickers list models live from each provider (`UserHub.listModels`, cached 10 minutes). `defaultModel` is only the first choice when an engine is picked.
- **Model facts (models.dev):** `UserHub.listModels` attaches `facts` (`ModelFacts` in `@kriyabot/protocol/hub-socket`) to each model it knows, and `UserHub.modelFacts({ engineId, model })` answers for one model (the chat page's attach button and context ring).
  - Source: `https://models.dev/api.json`, fetched by `loadModelsDev` (`@kriyabot/engines/models-dev`), trimmed to the five mapped providers and the fields we read (about 160 KB of 6 MB), and kept 24 hours in isolate memory plus the Cache API (`models-dev` cache, one entry per data centre, shared by all users). Cache API over KV: no binding, no writes billed, and a miss costs one public fetch. A failed fetch is retried after 10 minutes; until then there are no facts and everything behaves as before.
  - Mapping (`FACT_SOURCES`): each engine reads its own provider entry, so price and window come from where the model runs (gpt-oss-120b is $0.35/$0.75 per M on Workers AI, $0.016/$0.059 on OpenRouter). Codex and Claude Code read `openai` / `anthropic` for capabilities only and always price as `{ kind: "plan" }`; a direct-API price never shows for a subscription engine, and a plan never for an API one.
  - Uses: picker rows show glyphs (images, tools, reasoning), the context window and the price ("$3 · $15 /M", "In plan"); `attachmentSupport` / `attachmentCaps` take image and raw-PDF support from the input modalities, falling back to the old rules (Workers AI vision regex); the context ring uses `facts.context` when the engine reports no window.
- **Gateway:** metadata tags every call with `userId`, `botId` and `turnId`.
- **Tool loop:** the harness runs it, up to `MAX_STEPS` (40) steps (`stopWhen`). On a turn the user watches (not background), `turnBudget` (`@kriyabot/engines/turn-budget`) is asked before each step through `prepareStep`: after a minute without text to the user the step's instructions ask for a one-line update, after three minutes to wrap up, after five tools are off (`toolChoice: "none"`) so it answers. CLI engines run their own loop and get no budget.

### Fallback

A bot may keep up to three fallbacks (`bots.fallbacks`, ordered `EngineChoice`s; Bot settings → Engine, under the background model, one `ModelPicker` row each in `FallbackPicker`). Engines and models are not tied: a fallback can be another model of the same engine. Each turn (`runTurn` in BotAgent `turns.ts`) works through them with the pure rules in `@kriyabot/chat/engine-fallback`:

1. **Candidates:** the main engine and model (the background model on background turns), then each fallback once (`engineCandidates`; the hub also drops duplicates when it saves).
2. **First pick:** only a bot with fallbacks reads `UserHub.engineStatus()` (one RPC; plan readings up to 10 minutes old). `nextEngine` takes the first candidate that is ready (signed in or keyed in Kriya; a CLI on the bot's runner always counts as ready), not cooling down from a failure, and with room in its plan (`windowExhausted`: a plan-wide window, or the model's own week, at 100% and not reset). When the main one is passed over, the chat logs an `engine_switch` saying why. When nothing is ready, the main one runs anyway and its own failure tells the user what to do.
3. **Failure:** an engine's failure (a thrown error, an API engine's `error` event, or Claude Code's short limit reply) is held back while `fallbackReason` reads it: a usage limit (`usageLimitIn`), missing credits, a refused sign-in or key, or a provider error (`rate` / `network` from `classifyUserError`). Any other failure (too long a chat, the runner offline, the vendor's edge, the user's Stop) stands as before. A fallback failure is recorded with `UserHub.noteEngineFailure` (`engine_failures`): every bot then skips that engine (a `provider` failure only that model) until `cooldownUntil` (30 minutes, or the limit's named reset when later). If another candidate is left, the BotAgent logs `engine_switch` (from, to, reason) and runs the turn again there; else the held failure is logged as it would have been (a limit still holds the chat's queue, §7 Usage limits).
4. **Success:** a turn that gets through on an engine with a recorded failure clears it (`clearEngineFailures`).

It is per turn: the next message starts from the main engine again, unless it is still cooling down. The `engine_switch` event ends the reply streaming before it (the projection closes it, as a tool call does) and the chat draws it as a quiet divider, `EngineSwitchLine` in `entities/timeline`: "Switched to Codex · Claude Code hit its limit" (`switchNote`; a move within one engine names the model).

**Moving between CLIs:** a CLI session belongs to the engine that opened it (`threads.resume_engine`), so `resumeCursorOf(storage, threadId, engineId)` gives another engine none. The new engine opens a fresh session with the chat's budgeted handoff (`transcriptForCli`: the opening request, the latest messages, older ones shortened, the work steps, a pointer to `history_read`) and the persona; the next turn on the first engine starts fresh the same way.

**Engine status for bots:** the built-in `engine_status` (`@kriyabot/tools/engine-status`, rule key `engines`, a read allowed by default) lists every engine from `UserHub.engineStatus()`: signed in or keyed, the plan, each window's room left and reset, failures being skipped, then the bot's own engine and fallbacks. Karta's role tells it to check before putting a bot on a subscription engine.

### CLI engines

Each CLI engine is the unmodified vendor CLI, driven over ACP by the runner (§9):

| Engine        | Process            | Login, run inside the sandbox; the UI shows only the link or code |
| ------------- | ------------------ | ----------------------------------------------------------------- |
| `codex`       | `codex-acp`        | `codex login --device-auth`                                       |
| `claude-code` | `claude-agent-acp` | `claude auth login --claudeai`, then the user pastes the code     |

**Not yet:** Cursor (`cursor-agent acp`), Gemini (`gemini --experimental-acp`) or any other ACP binary.

**Subscription rules:**

- Kriyabot contains **no OAuth client code** for ChatGPT. The CLI owns its credentials; Kriyabot only stores the CLI's own login file, sealed.
- Adapters start from a clean environment without vendor API keys or base URLs (`childEnvironment` on the runner), so a stray `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` never moves a subscription session off the subscription.
- Engine accounts belong to one user and are never shared or transferred.
- **ChatGPT-plan login:** the sandbox sign-in (§6) works, but hosted use of a plan needs OpenAI's approval, so the local runner (§9) is the intended path; hosted Codex can also use an API key.
- If an ACP adapter falls behind its CLI, add a native driver (Claude `stream-json`, `codex app-server`) behind the same interface.

## 5. Request entry and auth

1. Every request is checked in the Worker entry (`server/entry.ts`) or the API's `requireUser` middleware (`server/api`). `identify(req) → userId` comes from the Better Auth session: the cookie (same-origin pages, and their WebSocket upgrades) or `Authorization: Bearer <token>` (Better Auth's `bearer()` plugin; the desktop app, whose main process adds the header to every request to Kriya, sockets included).
2. `/agents/user-hub/<id>` requires `id == userId`. `/agents/bot-agent/<id>` requires the id to start with `userId:`, and the user's hub must still have that bot (`UserHub.hasBot`, DO RPC): an unknown or deleted bot id gets 404 instead of waking an empty BotAgent that writes storage. API bot reads (`userBot`) make the same check. `/agents/room-agent/<id>` gets the same check through `UserHub.hasRoom`.
3. Some paths carry their own credential instead:

   | Path                                        | Credential                                                       |
   | ------------------------------------------- | ---------------------------------------------------------------- |
   | `/gw/mcp`                                   | turn token                                                       |
   | `/hooks/<userId>/<botId>/<hookId>/<secret>` | the URL's secret, compared in constant time; optional HMAC (§11) |
   | `/oauth/callback`                           | MCP OAuth state                                                  |
   | `/connectors/oauth/callback`                | MCP OAuth state (fixed-client servers)                           |
   | `/api/auth/*`                               | Better Auth itself                                               |
   | `/runner/*`                                 | the runner's own `userId.runnerId.secret`                        |

4. Sign-up is email + password (or Google) and invite-only (`decideSignUp` in `@kriyabot/auth/sign-up-policy`):
   - The first account on `OWNER_EMAIL` needs no invite and becomes `owner`.
   - Everyone else sends `inviteCode` in the `/api/auth/sign-up/email` body. Better Auth's `user.create.before` hook claims the invite atomically, so a code is spent once; an invite locked to an email accepts only that email.
   - New accounts get a `user_roles` row: `owner` or `member`.
   - Owners and admins mint codes with `POST /api/invites` (`{ email? }` → `{ code }`).
   - **Google sign-in** (optional `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, a web client separate from the connectors' agent client): it signs in to the account already on that Google address (account linking, Google trusted, `requireLocalEmailVerified: false`) or creates the owner's; any other new address needs an invite, so it is refused. The desktop app picks a random nonce and opens `/desktop/google?handoff=<nonce>` in the system browser, which sets the `kriya_handoff` cookie and starts Better Auth's Google flow there (its state cookie must live in that browser). Google returns to `/api/auth/callback/google`, then `/desktop/signed-in`, which mints a one-time token (`oneTimeToken` plugin, hashed, 3 minutes), leaves it in `OAUTH_KV` under `desktop-handoff:<nonce>` (3 minutes) and also links `kriyabot://signed-in?token=…` as a fallback. The app polls `GET /api/desktop/handoff/<nonce>` (unauthenticated: the nonce is the credential; handed out once), then posts the token to `/api/auth/one-time-token/verify`, whose `set-auth-token` the main process keeps like any sign-in.
   - `GET /api/site-favicon?domain=<host>` (signed in) returns a site's raster favicon for chat link chips. The Worker fetches it (Google, then DuckDuckGo) so the browser never asks a third party, and keeps it a week in the Cache API.
   - `POST /api/transcribe` (signed in) turns a composer voice note (16 kHz mono WAV, under 5 minutes) into `{ text }` with Whisper (`@cf/openai/whisper-large-v3-turbo`) on Workers AI. The audio is not stored; usage runs on the Workers AI free daily allowance.
5. Every turn first calls `claimTurn` (`@kriyabot/auth/usage`, D1 `user_limits` / `usage_months`): a turned-off user or one at their monthly turn cap gets the refusal as the turn's error, with no model call (§14 People and caps).

### MCP server

Kriyabot is itself an MCP server at `/mcp`, so MCP clients (Claude Code, Cursor, …) can use the user's bots.

- **Sign-in:** the Worker's default export is `@cloudflare/workers-oauth-provider` (`OAuthProvider`, made on the first request because its resource is `${BETTER_AUTH_URL}/mcp`). It serves discovery, dynamic client registration (`/oauth/register`) and tokens (`/oauth/token`); grants live hashed in KV (`OAUTH_KV`).
- **Consent:** `/oauth/authorize` is ours. Not signed in: to `/sign-in?redirect=…` and back. Then the library's `describeConsent` / `beginConsent` render `consentPage` (client name, verified domain or "not verified", where access goes, a warning for local apps, the scopes); Allow runs `approveConsent` and `completeAuthorization` with props `{ userId, client }`.
- **Scopes:** `kriyabot:read` (bots, rooms, chats, inbox, routines) is required; `kriyabot:act` adds `message_bot`, `message_room`, `answer_card`, `run_routine`, all as the user. Bots still ask before changing anything; their cards wait in the inbox.
- **Tools:** the stateless `createMcpHandler` (agents SDK) runs `buildMcpServer` with a `KriyabotApi` bound to the token's user (UserHub, BotAgents, RoomAgents). `message_bot` writes in the client's own chat ("MCP · <client>") unless given one, queues if busy, and waits up to 90 s for the reply.

## 6. Flows

### Connect a subscription engine

```
Settings "Sign in to Codex" → UserHub.startEngineLogin → Sandbox.startLogin
  ─► runs `codex login --device-auth` in the container (CODEX_HOME=~/.codex-login)
  ─► returns the CLI's link + one-time code; the user signs in to ChatGPT in their own browser
UI polls UserHub.engineLoginStatus every 3 s → Sandbox.collectLogin
  ─► the pending sign-in lives in Sandbox storage, so it survives the DO being evicted
  ─► once the CLI has written ~/.codex-login/auth.json: hands it over once, deletes it in the container
  ─► hub seals it as "codex-auth" with the user key (§12), same as a pasted key
fallback: paste ~/.codex/auth.json from `codex login` on the user's own machine
expired login: a 401/unauthorized from the CLI becomes "Sign in again in Settings"
Claude Code: `claude auth login --claudeai` prints an authorize link; the user approves and pastes the
  code Claude's page shows into Settings → UserHub.submitEngineLogin → Sandbox.submitLoginCode types it
  into the waiting CLI → its `.credentials.json` is sealed as "claude-auth" (re-sealed when refreshed)
each CLI turn: hub opens it → Sandbox writes ~/.codex/auth.json (mode 600) → codex-acp runs
  ─► if Codex refreshed the file during the turn, the hub re-seals the new contents
```

### Chats

A bot has many chats (`threads`). The chat list (`listThreads`, newest activity first) is a BotAgent callable and is broadcast as a `threads` message whenever it changes. A chat takes its title from its first message, then, once the first turn is done, from a small Workers AI model (`TITLE_MODEL`) for every bot; a renamed chat keeps its name (`threads.title_source`); deleting archives it (the log stays), and the last chat is replaced by a new empty one. Each chat keeps its own CLI session (`threads.resume_cursor`). The URL carries `?thread=`; without it the most recent chat opens.

- **Side chats** (`/btw`; `@kriyabot/chat/side-chats`, `side-chat-store`; BotAgent `side_chats`, `side-chats.ts`): `/btw <question>` sent from the composer (`sideQuestion`), or "Side chat" in its `/` menu, forks the chat through its newest finished turn into a side chat (`openSideChat`: `branchThread` plus a `side_chats` row, one per request id; a running turn stays in the parent, so the chat never waits) and asks the question there. A chat with no finished turn has nothing to fork and is refused. The side chat docks beside the chat (`SideChatPanel` in `pages/chat`, the Changes drawer's surface) with its own timeline (only its messages after `forked_seq`) and composer; the header's side chat button reopens the newest one. Its engine is told it is a side chat (`sideChatBrief`: instructions for API engines, the handoff for a CLI's new session). The chat list tags side chats ("Side chat", `ThreadSummary.side`).
  - **Bring back** (`bringBack`; the panel's header, or the header of a side chat opened full size) summarizes the side chat's messages since the fork (or since its last bring back) with Workers AI (`bringBackPrompt`, `cleanNote`) into a `note` event appended to the parent chat's newest turn, running or not. Not a user message and not a turn of its own: it does not move the turn's footer (`reduceTurnTimes`) or mark the chat running, it shows as a quiet line (`NoteLine`), and the bot reads it next turn. API engines get the chat's newest notes in their instructions (`notesSection`); a CLI keeps its session, so the turn after a note gets it with the message (`freshNotes`: the notes on the chat's previous turn) and a new session's handoff carries the earlier ones. A log event, so it replays, branches and survives compaction like the rest of the chat.
  - **Idle archive:** opening one schedules `expireSideChat` a day out; it archives a side chat with nothing new for `SIDE_CHAT_IDLE_MS` (a day) and no reply running, or looks again when it next could be (`sideChatExpiry`).
- **Suggested next prompt** (`@kriyabot/chat/next-prompt`): after a turn that finished cleanly, with nothing running and no approval or question card open (`nextPromptPlan`), the empty composer shows one suggestion in grey (`PromptEditor`'s `suggestion`, `SuggestionPlugin`); Tab or → takes it as the draft, and typing ignores it. It is the bot's first `suggest_replies` reply when the turn has one; otherwise the BotAgent's `nextPrompt({ threadId, turnId })` writes one (`nextPromptPrompt`, `cleanNextPrompt`, `generateNextPrompt` in `@kriyabot/engines/next-prompt-gen`), once per turn, kept under `next-prompt:<threadId>`: with Workers AI for CLI and Workers AI bots, with the bot's background model (else its model) on the user's key for API bots, and none for an API bot without its key (`nextPromptSource`). Settings → Appearance → Composer turns it off on this device (`useNextPromptSetting`).
- **Outline:** with two or more user messages and a wide enough window, the chat's left gutter shows one bar per user message (`features/chat-outline`, at most 24, neighbours sharing a bar past that). An IntersectionObserver on the messages (`data-turn-seq`) brightens the one turn being read (the last message past a line 35% down the chat, or the last turn at the end); hovering a bar peeks at the message, the reply's start and the time; clicking releases stick-to-bottom and scrolls the message to the top.

### Attachments

Users attach files to a chat or room message. `@kriyabot/attachments` owns the rules; `AttachmentRef` (`{ id, name, mime, size }`) is in `@kriyabot/protocol/attachments`.

- **Upload:** `POST /api/attachments?name=<file name>` (signed in; raw body, `Content-Type` = the file's type) stores the file in R2 `BLOBS` at `u/<userId>/attachments/<uuid>` and returns its ref. Limits: 25 MiB per file, 10 files per message. Types are allow-listed (`ATTACHMENT_TYPES`: PNG, JPEG, GIF, WebP, PDF, text, Markdown, CSV, TSV, JSON, XLSX/XLS/ODS, MP3/M4A/WAV/OGG/WebM/FLAC audio, MP4/WebM/MOV video); images, PDFs and text must match their leading bytes. No upload or shared file is ever HTML or SVG; bot views (below) are the one, sandboxed, exception, and they are never stored as files.
- **Serve:** `GET /api/attachments/<id>` to its owner only (the key is built from the session). Raster images are inline for previews; everything else, or `?download=1`, is `application/octet-stream` with an RFC 6266 `Content-Disposition`, `nosniff` and a `sandbox` CSP.
- **Send:** `SendInput.attachments` carries refs; text may be empty when files are attached. The BotAgent re-reads each ref's name, type and size from R2 (a missing file fails the send), and the `user_msg` event stores the refs, never bytes. The `messages` projection (`messages.attachments`) and `queued.attachments` keep them as JSON, so the browser's `ChatMessage.attachments` renders chips and thumbnails.
- **API engines:** `buildContext` carries refs on `TurnMessage.attachments`; the newest 10 in context are loaded (`loadAttachments`), older ones become one-line notes. `attachmentSupport` / `attachmentCaps` decide per engine and model: images become image parts for models that see (models.dev input modalities when known, else Workers AI only for vision models), otherwise a note; PDFs are file parts for Anthropic, OpenAI and Google models that read PDFs, and Markdown from Workers AI `toMarkdown` elsewhere; text files are inlined (40k characters, then a truncation marker); spreadsheets go through `toMarkdown`; audio becomes a Whisper transcript; video is a note. Conversions and transcripts are cached in R2 beside the file (`.md`, `.transcript`). Images over 10 MB and raw bytes beyond 40 MB per turn become notes.
- **Rooms:** `RoomSendInput.attachments` carries refs; the RoomAgent checks each against R2 (name, type and size from R2), stores them in `messages.attachments` (versioned schema `ROOM_AGENT_MIGRATIONS`), and names them in the turn text. Each member gets the files it has not seen (`unseenAttachments`, at most 10) through `BotAgent.roomMessage`, which checks them again and puts them on its `user_msg`, so API and CLI engines read them as in a chat. The room composer accepts every allowed type; a bot whose model cannot read one gets a note.
- **Bot files:** the built-in `file_create` tool (`FILE_CREATE`, rule key `files`, allowed by default; CLI bots reach it through `/gw/mcp`) shares a file with the user. `prepareBotFile` takes the type from the name's extension (the upload allow-list, so no HTML or SVG), text or base64 content, checks magic bytes and the 25 MiB cap; the file is stored like an upload and its ref rides on the call's `tool_end` event (`files`). The chat shows it as a download chip under the call; in a room, `roomMessage` returns the turn's files and the RoomAgent stores them on the bot's line. There is no per-user storage cap.
- **Bot views:** the built-in `render_html` tool (`RENDER_HTML`, rule key `views`, allowed by default; CLI bots reach it through `/gw/mcp`) shows the user a self-contained HTML view (a chart, table or small dashboard) under the call. `prepareView` (`@kriyabot/attachments/html-view`) needs a title and non-empty HTML of at most 512 KiB whose inline scripts parse and whose CSS uses no viewport-height units (the frame grows to fit the view, so `100vh` would grow without end); the `HtmlView` (`{ title, html }`, `@kriyabot/protocol/html-view`) rides on the call's `tool_end` event (`view`), so it goes when the chat goes. In a room, the RoomAgent stores the turn's views on the bot's line (`messages.views`). Nothing is stored in R2, and a view never runs in the app's origin:
  - **Frame page:** the desktop app serves `app://kriyabot/view-frame` (`VIEW_FRAME_PATH`, `VIEW_FRAME_HTML` in `@kriyabot/attachments/view-frame`) from its protocol handler, with `VIEW_CSP` as its header: `default-src 'none'`, `connect-src 'none'`, `form-action 'none'`, `base-uri 'none'`, images and media from `data:`/`blob:`, and scripts, styles and fonts only from the exact jsDelivr package folders in `VIEW_LIBRARIES` (`@kriyabot/protocol/html-view`: Chart.js 4.5.1, D3 7.9.0, plus the two `@fontsource-variable` font packages). The `render_html` description is built from the same list, and `prepareView` refuses any other `<script src>` with the working URLs. Before writing the view the frame page makes every `RTC*`/`webkitRTC*`/`WebTransport` global a fixed `undefined` (Chromium does not apply `connect-src` to WebRTC), removes every nested frame, object or embed the moment it is added (CSP does not stop `srcdoc`/`javascript:` frames, which get a fresh realm), and takes away shadow-root and HTML-parsing APIs that could hide one. The desktop also sets `disable_non_proxied_udp` on every webContents (`limitWebRtc`). It is its own document on purpose: a `srcdoc` frame inherits the app page's CSP, which blocks the CDN (chart libraries, fonts) and, in production, inline script.
  - **Show:** the chat (and a room's live turn) puts each view under its call in an `<iframe src="/view-frame" sandbox="allow-scripts" referrerpolicy="no-referrer">`. Without `allow-same-origin` its script runs in an opaque origin, away from the app's cookies, storage and DOM. Frame and chat speak MCP Apps JSON-RPC (`VIEW_METHODS` in `@kriyabot/protocol/html-view`), so views and MCP Apps can share one bridge. The frame posts `ui/notifications/sandbox-proxy-ready`; the chat answers once with `ui/notifications/sandbox-resource-ready` carrying `frameView(html, appearance)` (policy `<meta>`, theme variables, base sheet, Chart.js defaults, height and link script) and the frame writes it into itself. The view then posts `ui/notifications/size-changed` and `ui/open-link` requests; the chat opens a link only while the frame has focus and the user has just clicked (`navigator.userActivation`), since a view's script can post the request itself, and posts light/dark switches as `ui/notifications/host-context-changed`. An Escape the view does not handle comes out as `kriya/notifications/escape` (ours, not MCP Apps'), so full screen closes with focus inside the frame.
  - **Preview:** `html_preview` (`HTML_PREVIEW`, a read under rule key `views`) lets a bot check a view before `render_html` shows it. It is offered only while a desktop app with the `preview` runner capability is online (`RunnerHub.canPreview` at turn start); with none, the bot renders directly. The BotAgent runs `prepareView`'s checks first, then `RunnerHub.previewView({ html, appearance })` sends `view.preview` to that app and waits up to 30 s for `view.previewed { preview | error }`. The desktop (`view-preview.ts`, one check at a time) opens a hidden offscreen window on a `data:` host page holding the same sandboxed frame on `app://kriyabot/view-frame` as the chat, sends it `frameView(html, appearance)`, waits for load plus 1 s for charts, then measures from inside the frame at each of `PREVIEW_WIDTHS` (360, 728): content height, sideways overflow and canvases with no painted pixel. It keeps the view frame's console lines (script errors, CSP blocks) up to the measuring, deduplicated, at most 20. Each script it runs in the window gives up after 3 s, so a hung view fails the check, and the window is destroyed after. `previewReport` turns the result into the tool's text. Tool results are text, so the bot gets no screenshot.
  - **Controls:** a small bar shows on hover over a view: full screen, copy HTML, download and reload. Full screen is a fresh frame in a full-window dialog at reading width with zoom (50–200%, plain `+`/`-`/`0`, since the app menu keeps ⌘+/⌘− for window zoom). Download saves `frameView(html, appearance)` as `viewFileName(title)`, so the file opens in a browser as it looks in the chat.
  - **Self-check:** the bot cannot screenshot its own view yet.
- **Reply blocks:** the built-in `show` tool (`SHOW` in `@kriyabot/tools/reply-tools`, rule key `blocks`, a read, so allowed by default; CLI bots reach it through `/gw/mcp`) draws up to 6 blocks under the call, lighter than a view: `stats` (2–4 headline numbers, each a label, value and optional delta), `list` (up to 20 rows: label, value, detail, http(s) link and a verdict tag whose tone is good, warn, bad or neutral), `callout` (short markdown, tone warn, good or info) and `actions` (1–3 buttons; a tap sends the button's text as the user's message). `prepareShow` parses the input with `ShowBlocks` (`@kriyabot/protocol/reply-blocks`) and the blocks ride on the call's `tool_end` (`blocks`) as data, never HTML; the chat draws them under the call (`ShowBlocks` in `entities/timeline`). Rooms do not show them yet.
- **Reactions:** `react` (`REACT` in `@kriyabot/tools/reply-tools`, rule key `reactions`, allowed by default, chat turns only) puts one emoji (`isSingleEmoji`: one grapheme that is a pictograph, a flag or a keycap) on the user's newest message in the chat, in place of a reply or with one. The call's `tool_end` keeps `reaction: { seq, emoji }` (`Reaction`), the seq naming the message; the chat folds them with `reactionsBySeq` (`@kriyabot/chat/tool-calls`, a later one replaces an earlier) into a badge on that bubble, and the call has no chip. A turn whose last call is `react` is not a stall (`TurnEnding.endedOnReaction`), and a finished bot message with no words draws nothing, so a reaction-only turn shows no empty bubble.
- **Pinned messages:** the user pins or unpins any finished message from its hover action (`PinToggle`); the bot pins with `pin_message` (`PIN_MESSAGE` in `@kriyabot/tools/pin-message`, rule key `pins`, allowed by default): `quote`, a few words from a message of this chat, picks the newest message containing them, and no quote picks the user's newest (`pinTarget` in `@kriyabot/chat/pins`). Pins live in the BotAgent's `pins` table (`@kriyabot/chat/pin-store`), keyed by the message's first seq, with an excerpt of its text (one line, 200 characters) and who pinned it; a bot keeps at most `MAX_PINS` (100). Callables `pins`, `pinMessage({ seq })` and `unpinMessage({ seq })`; every change broadcasts a `pins` message (`PinsMessage`). The chat header shows a pin button with the count across the bot's chats (`PinsButton` in `features/pinned-messages`, hidden while none; pins in archived chats are left out); its list opens the pin's chat with `?at=<seq>`, which scrolls to the message once loaded (a message older than the loaded window just opens its chat).
- **Quick replies:** `suggest_replies` (`SUGGEST_REPLIES`, rule key `quick-replies`, allowed by default) takes 1–3 distinct replies of at most 40 characters (`QuickReplies`), kept on the call's `tool_end` (`replies`). The chat shows them as chips under the newest turn's footer only while that turn finished cleanly and nothing runs (`latestTurnOffers`, `@kriyabot/chat/turn-offers`); a tap sends the chip's text, and any message the user sends starts a newer turn, which clears them.
- **Cleanup:** the UserHub schedules `sweepUploads` daily (cron `17 4 * * *`). It asks every BotAgent and RoomAgent for the ids they refer to (`attachmentIds`: messages, queue, shared files, room log) and deletes objects under `u/<userId>/attachments/` and the retired `u/<userId>/pages/` older than a day that none names (`orphanKeys`; cached `.md` and `.transcript` go with their file). Unsent uploads and the files of deleted bots and rooms go this way. If any agent fails to answer, nothing is deleted.
- **CLI engines:** before the turn, the message's files are written into the bot's folder at `attachments/<seq>/<name>` (a sandbox turn also writes back the thread's newest 10 files that are missing, `threadFiles`, since the container may have restarted) (sandbox: streamed from R2 into the container; local runner: downloaded from `GET /runner/attachments/<id>` with the runner's token), and the prompt lists their paths as information.

### Memory

Two layers, both plain markdown files:

- **Per bot** (BotAgent `memory`): `MEMORY.md` goes into every prompt of that bot; other files (`notes/people.md`, …) are read on demand with `memory_read`. The bot writes them with `memory_write` (allowed by default); the user edits them in the bot's settings (Memory card).
- **Shared** (UserHub `user_memory`): `USER.md`, what every bot of the user knows about them. Edited in Settings → Memory; a bot updates it with `user_memory_write`, which asks first.

- **Essential and searchable memory:** MEMORY.md is the essential memory, in every prompt and kept under 8k characters (`fitBudget` moves the oldest entries to `archive.md`). Every memory file, the archive included, is in a full-text index (`memory_fts`, FTS5, kept in step by triggers on `memory`), and the bot finds them with `memory_search` (BM25 ranking, snippets) instead of reading files whole. The prompt says so under MEMORY.md.
- **Context compaction** (`@kriyabot/chat/compaction`, `compaction-store`; BotAgent `thread_compaction`): before a turn, when the last request's context plus the new message (characters / 4) passes 80% of the model's window (models.dev facts), every message but the latest 6 is folded into a summary by Workers AI (`generateSummary`), together with any earlier summary. API engines then get the summary in their instructions and only the messages after it; CLI engines start a new session whose handoff opens with the summary (`transcriptForCli`). It compacts again only after the context grew by `max(1024, 5% of window)`, and after two failed summaries in a row a chat stops trying and runs as before.
- **Ask before resuming a cold cache** (`@kriyabot/chat/cold-cache`): sending into a chat whose context is 100k tokens or more and whose last turn ended 70 minutes or more ago first shows a strip above the composer, since the provider's prompt cache has expired and the message would re-read the whole context at full price. Resume sends as is; Compact first sends with `SendInput.compact`, and the BotAgent compacts the chat (`compactNow`, no size threshold) before the turn reads it; Start fresh moves the draft into a new chat. It applies to CLI and API bots alike: CLIs spend plan quota and API providers bill a cold prefix at full input price, and the context ring's size (`context`) covers both.
- **Background memory review** (`@kriyabot/tools/memory-review`; BotAgent `memory_review`): after 10, then 20, then every 40 finished chat turns, one tool-less Workers AI call reads the chats since the last review and MEMORY.md and returns JSON to add (at most 5), update or forget entries. Only the bot's own entries change: lines the user wrote (from memory history, `userLines`) are marked in the prompt and skipped when applying. Changes land as one revision by `system`; a failed call waits for the next threshold.
- **Branch a chat** (`branchThread`; BotAgent `branches`, one row per request id): "Branch from here" under a finished turn copies the chat's turns up to it into a new chat titled "… (branch)", with their messages and tool calls but not their cards. Refused while a reply is being written; a repeated request returns the same branch. A CLI bot starts it in a new session from the handoff summary, told that its workspace files may or may not have been reverted. When a later turn changed files, the app first asks "Revert files too?" (see Checkpoints and changes).
- **Edit and resend:** the user's latest message, when it opened its turn and no reply is running, has an Edit action. It branches through the turn before it (`turnId - 1`; turns of the chat up to that id), or opens a new chat when it was the chat's first turn, puts the message's text in the branch's draft, and opens it. Files on the message are not carried over. When its turn or a later one changed files, the app first asks "Revert files too?", as for a branch. A message steered into a running turn has no Edit, since the cut before its turn would also drop the message that opened it.
- **Staged writes** (`@kriyabot/tools/memory-stage`; BotAgent `memory_staged`): a bot's `memory_write`, `memory_note` and `memory_forget` during a turn are held per turn, and the bot reads its own staged files. When the turn finishes they are saved through `saveMemory` (`commitStagedMemory`); a stopped or failed turn drops them, and a restart drops every turn's. A file someone else changed since the turn first wrote it keeps their version.
- **History** (`memory_revisions`, same table in the BotAgent and the UserHub; `@kriyabot/tools/memory-history`): every write and delete of a memory file becomes an immutable version, in the same transaction as the write: the body (secrets redacted; NULL for a deletion), who made it (`user`, `bot:<id>`, `system`) and, for a bot, the chat turn it came from (`source`, set by the BotAgent, never from model arguments). A file written before history existed gets its content as version 1 (`earlier`) on its next change. Bot writes reach USER.md through `UserHub.botWriteUserMemory`, so they never read as the user's.
  - **Conflicts:** the bot's Memory card saves and deletes with the `rev` it loaded (`expectedRev`); a file changed since gets a `conflict` socket error instead of being overwritten. USER.md keeps its `expectedUpdatedAt` check.
  - **Restore:** "History" (Memory card; Settings → Memory) lists the newest 100 versions with a line diff and a link to the source chat. Restore (`restoreMemory`, `restoreUserMemory`) saves the old version as a new one (a deleted version deletes the file), only while the file's newest version is still the one the user saw.

API engines get both through `memoryNotes` in the system prompt; CLI engines get them in their session's system prompt. A CLI keeps the system prompt its session began with, so when the instructions change (`threads.persona_hash`), the next message in that chat restates them (`withChangedInstructions`). Every turn also gets the clock in the user's time zone (`clockLine`; the zone is the one the app sends with each message, kept per bot under `user-timezone`): in the system prompt for API engines, after the message for CLI engines (`withClock`), so calendar times are the user's.

### Skills

A skill is a `SKILL.md` (name, description, instructions) in the user's library (UserHub `skills`). It reaches every bot (`global`) or chosen bots (`bot_skills`). Skills arrive three ways: written or pasted in Settings → Skills, installed from a source (below), or drafted by a bot with the `skill_save` tool (a card asks first; the skill is given to that bot). `writing-for-agents` is seeded into every library as a global skill, and an API bot must `skill_read` it before `skill_save` succeeds.

- **Installing** (`@kriyabot/skills/skill-ref`, `skill-bundle`, `skill-fetch`; Settings → Skills → Add skills): the user pastes an `npx skills add …` command (only parsed, never run), `owner/repo[/path]`, a GitHub repo, tree or blob link, a skills.sh page, or a domain that publishes `/.well-known/agent-skills/index.json`.
  - `previewSkills` reads the source: a GitHub repo's tarball from codeload at its newest commit (or the ref given), or a site's index, each of whose files must match the digest the index publishes. Every folder with a `SKILL.md` is a skill (shallowest first); text files beside it are its resources (a root `SKILL.md` takes only `references/`, `scripts/`, `assets/`); binaries, files over 256 KiB and anything past 1 MiB per skill are left out and listed. Each skill gets a digest over its files.
  - The user reads each `SKILL.md` and its file list, ticks skills (status: new, installed, replaces yours) and chooses whether all bots get them. `installSkills` fetches the source again at the reviewed commit and refuses a skill whose digest changed; it stores the skill (`skills.version`, `skills.digest`) and its files (`skill_files`). Only the user installs: no bot tool or outside agent can. Editing an installed skill here drops its digest.
- **Turn footer:** one line under each turn: "Worked for 1m 13s" (or "Stopped after …"), then, once it finished, Copy (the turn's reply text, its bot messages joined), Branch from here, and Save as skill when the bot suggested one (below) (`TurnFooter` in `entities/timeline`). The buttons are always visible.
- **Save as skill:** the bot suggests it; nothing offers it automatically. After a multi-step run it expects the user to ask for again, the bot calls `skill_suggest` (`SKILL_SUGGEST` in `@kriyabot/tools/reply-tools`, rule key `skills`, a read, allowed by default) with a proposed name and one line on why (`SkillSuggestion`); its description tells the bot to suggest sparingly and never twice for the same workflow. The suggestion rides on the call's `tool_end` (`skill`). The newest turn's footer, if it finished cleanly and saved no skill (`latestTurnOffers`), shows "Save as skill" with the reason as its tooltip. Pressing it sends `saveAsSkillPrompt(name)` as the user's message: the bot writes the run up (steps in order, decisions and why, the result's shape, where to ask first, changing values as inputs, nothing secret) with `skill_save`, which still asks first.
- API engines see the skills index (names and descriptions) in the system prompt and load a skill's instructions with `skill_read`; the result lists its other files, and `skill_read` with `file` reads one.
- CLI engines get each skill written as `skills/<name>/SKILL.md` with its other files beside it (paths checked to stay inside the folder) in their state dir before every turn and load them natively; `skill_save` reaches them through `/gw/mcp`. Kriyabot never runs a skill's scripts; a CLI may, under its own permission mode and our approval cards.
- **Tags:** the composer (Lexical) inserts pills that are plain text: `@Name` for a bot (rooms), `/name` for a skill, `#name` for an MCP server; `@` lists all three, `/` skills, `#` servers. In a chat, `/` also lists the chat's actions under "Chat" (New chat, Attach files, Review changes, Second opinion, Side chat, Bot settings) and the approval modes (`SlashMenuPlugin`, `slashActions` in `pages/chat`; picking one clears what was typed and runs it), and a CLI bot's `/` its CLI's own slash commands (below). The menu spans the composer card's width. When the message being answered tags one of the bot's skills or servers (`tagHint` in `@kriyabot/chat/tags`; server names from `UserHub.serverNamesForBot`), the turn gets one `[The user tagged …]` line after it: appended to the last user message for API engines and to the prompt for CLI engines. Stored text is unchanged; chats render known tags as pills.
- **CLI commands:** ACP `available_commands_update` (sent after each session opens, even during a `session/load` replay, and again when the list changes) becomes a `commands` event that is never logged: the BotAgent keeps the latest list with the engine's id and name under `cli-commands` (`saveCliCommands`, unchanged lists write nothing) and broadcasts a `commands` message; `cliCommands()` reads it. The desktop (`useCliCommands`, a live snapshot like the chat list; ignored once the bot's engine changed) adds them to `/` under "<CLI> commands" (e.g. "Claude Code commands") with their descriptions, leaving out any that is one of the bot's skills (the CLI lists the skills Kriyabot writes for it). Picking one inserts plain `/name ` text, not a pill, so the CLI runs it. A message that starts with one of the stored commands (`isCliCommand`, for the same engine, with no attached files) goes to the CLI alone, with `command: true` on the turn: no clock line, tag hints, persona or transcript before or after it, since the CLI only runs a command that comes first and reads the rest as its arguments. When that turn opened a new session or the instructions had changed, it stores an empty persona hash, so the next turn restates them.

### Connect an MCP server

Settings → Connectors lists a curated directory of official vendor servers (`@kriyabot/tools/mcp-directory`), on shelves (popular, Google, developer, productivity, notes and knowledge, meeting notes, web research, Cloudflare; token servers: GitHub, Jina AI). Some entries carry the vendor's skills (`McpDirectorySkills`: a GitHub repo pinned to a commit and folder): when such a server first reaches `ready`, `UserHub.installServerSkills` installs them into the library as non-global skills at that commit, skipping names already there, once per entry (DO storage `directory-skills:<id>`), without ever affecting the connection. The page also searches the public MCP Registry through `UserHub.searchMcpDirectory` (results are unvetted; the page says so). Connect calls `UserHub.connectMcpServer(name, url)`; servers with OAuth hand back an `authUrl`, the user signs in there in the browser, and the agents SDK callback sends them to the Worker's `/server-connected` page, which opens `kriyabot://settings/mcp` in the desktop app (the page never shows the callback's error text). The settings list refetches whenever the window regains focus. Servers without self-registration (GitHub) take a bearer token in the custom-server form. Gmail and Google Calendar are Kriya's own connectors (`@kriyabot/tools/native-connectors`, addressed `kriya://gmail` and `kriya://google-calendar`), because Google's Workspace MCP servers only serve projects in its Developer Preview. They call Google's public Gmail and Calendar APIs (`native-tools`) and look like any other connected server: `UserHub.connectorState` merges them (table `native_connectors`) with the SDK's servers for the cards, per-bot switches, tool rows and rules, and `callMcpTool` runs them with the user's token. Gmail asks for `gmail.modify` (read, drafts, send, labels; never deletes), Calendar for `calendar.calendarlist.readonly` + `calendar.events`. They sign in with the instance's Google OAuth client for agents (optional Worker secrets `GOOGLE_AGENT_CLIENT_ID` / `GOOGLE_AGENT_CLIENT_SECRET`; without them connecting says so); the hub runs that sign-in itself (`mcp-oauth-clients`, `mcp-fixed-grants`): PKCE, `state` = `<nonce>.<serverId>`, the pending sign-in and then the sealed tokens in `mcp_grants` (AAD `mcp_grants:<server_id>`), refreshed a minute before expiry (one refresh at a time; a refused refresh starts a new sign-in). A registered client lists one exact redirect URI, so these return to the shared `/connectors/oauth/callback`: `mcp-callback:<id>` → userId in `OAUTH_KV` (deleted on disconnect) lets the Worker call that hub's `finishGrant`. A server whose token lapses (no refresh token, or revoked) goes back to `authenticating` with a fresh `authUrl`, and its card shows "Needs sign-in". In development the dev bundle registers `kriyabot://` too, so the `/server-connected` page reopens it. Bots then opt in per server on their own settings page (`/bots/$botId/settings`). Engines, servers and skills show their brand's mark (`EngineLogo`, `ServiceLogo` in `shared/ui/brand-logo`: Simple Icons marks, full-colour svgl logos in `shared/assets/brands` for multicolour brands such as Gmail, Slack and Figma, else the site's favicon).

### Connect an API key

A masked card sends the key to `UserHub.setApiKey(provider, key)`. The hub encrypts it with the user key and writes an `api_keys` row. The key never appears in chat or in the log.

### Create a bot

- **Home** (`/`, `pages/home`) is the default screen. A greeting sits over the chat composer (`Composer`: always a card, the text over one row of actions: attach and the mode pill left, the model picker, mic and send right), wired to Karta's newest chat: sending goes through the same `useBotThread` send and attachment flow as typing in Karta's chat, then opens that chat. Chips under it fill the box. A pill links to the Inbox while something needs the user, and the user's bots (Karta excluded, hidden ones left out) list below with their sidebar status dots, beside links to the gallery and the form.
- **New bot** (`/bots/new`, `pages/new-bot`) is a full page: two quicker paths (Karta's chat, the gallery), then a live preview of the bot's empty chat beside the form (face, name, role with "Write it for me"). The sidebar's + next to Bots, the command palette's "New bot" and the gallery's "From scratch" open it.

`UserHub.createBot` inserts the `bots` row (on Workers AI, with a face picked unlike the others), then wakes `BotAgent(userId:botId)`, whose start runs its migrations and creates thread #1. Rules start empty: each tool's default applies until the user saves one. MCP servers are allowed per bot afterwards (`bot_mcp_servers`).

### Bot templates

A template is an installable bot as data (`BotTemplate` in `@kriyabot/templates/template-schema`): name, category, tagline, description, creator, avatar, role brief, suggested engine, skills (whole `SKILL.md` text), required MCP servers (curated directory ids), routines (name, prompt, schedule, timezone) and starter prompts. It never carries memory, chats, webhook secrets, keys or tokens.

- **Gallery** (`/bots/gallery`): `UserHub.listTemplates` returns the built-in rows (`BUILTIN_TEMPLATES`) then every published one (D1 `bot_templates`, newest first), each with its skills' names and descriptions and its servers marked connected or not for this user. Category tabs and search run in the browser.
- **Install** (`UserHub.installTemplate({ templateId, timezone? })`): creates the bot through `createBot`, puts it on an engine the gallery never shows: the template's preferred engine if the user can run it (only Eng Supervisor has one, a coding CLI), else the engine and model most of the user's bots use, else the first engine they have a sign-in or key for, else Workers AI; saves its starter prompts, adds each skill to the library unless one with that name exists (then reuses it) and gives it to the bot, allows the required servers the user has connected, and creates its routines on the BotAgent in the browser's timezone, paused. Returns the bot, the servers still to connect, the skills added and the routine count.
- **Publish** (`UserHub.publishTemplate({ botId, category, tagline, description, starterPrompts? })`): snapshots the bot (`snapshotTemplate`): role, avatar, engine, its own skills' text (not global ones), the names of its MCP servers that are curated directory ids (custom URLs and their tokens stay behind), its routines without watches. One row per creator and bot, so publishing again updates it. `templateOfBot` reads it back; `unpublishTemplate` deletes it for its creator only. Creator name comes from the D1 `user` row.

### Turn on an API engine

```
1  UI ─WS─► BotAgent.send({threadId, text, clientId}) → append user_msg → reduce → broadcast
2  input = buildContext(bot, memory, tools, recent)
3  @kriyabot/engines (api driver) streams via AI Gateway (key decrypted for this request only)
4  per event: append → reduce → broadcast
     tool call → decide(): allow → run (§7) · ask → card (§8) · block → "blocked by rule"
     loopGuard trips → error event, turn ends
5  append usage, done
```

### Turn on a CLI engine

```
1  append user_msg; input = buildContext(...)
2  token = mintTurnToken({userId, botId, threadId, turnId, exp:+30m})   HMAC(GATEWAY_SECRET)
3  runCliTurn: bots.runner_id set → RunnerHub.runTurn (§9 Local runner)
               else → Sandbox(userId).runAcpTurn(turn, bridge) over DO RPC (the container starts if asleep)
4  the CLI's sealed login (codex-auth / claude-auth) is written into its state dir; skills, files
5  acpLaunch → spawn the adapter in the chat's working folder (/workspace/<botId>; on a runner the
     bot's folder, or a project chat's project folder, §9 Projects) → initialize
     → session/load(resumeCursor) | session/new({cwd, mcpServers:[kriya → /gw/mcp, Bearer token]})
     → session/set_mode(mode), session/set_model → session/prompt
6  ACP → EngineEvent:  agent_message_chunk→text · tool_call(_update)→tool_start/end
                       session/request_permission→approval (JSON-RPC id held open)
7  per event: append → reduce → broadcast   (identical to the API path)
8  CLI-native tools (Bash, Edit) run in that folder; Kriyabot and MCP tools go through /gw/mcp
9  turn ends → threads.resume_cursor; append changes (§7 Checkpoints), usage, done
10 if the CLI refreshed its login during the turn → the hub re-seals it
```

`mode` is the engine's fixed ACP session mode (`acpMode` / `runnerAcpMode` in `@kriyabot/engines/catalog`, set with `session/set_mode`): one in which the CLI asks before every change (Claude Code's `default`; Codex's `read-only` on a local runner, while hosted Codex keeps its default mode, since its OS sandbox does not run in the container), so its own edits and commands reach `cliPermission` and our cards. The mode is a security boundary: if the CLI refuses it, the turn fails before the prompt is sent, rather than running in whatever mode the CLI defaults to. How much a chat asks is decided on our side, by the chat's approval mode (§8), never by loosening the CLI's mode. A second opinion's guest turn uses `readOnlyAcpMode` when the engine has one (Codex's `read-only`); Claude Code keeps `default`, where every change asks and the guest refuses it.

The gateway runs `decide()` on Kriyabot and MCP tools whatever the CLI mode.

## 7. Tools and MCP

- **The UserHub is the only MCP client.**
  - Tool rows are derived per turn, never stored: built-ins from code, MCP tools from the agents SDK's server state. The stored fact is `bot_mcp_servers` (which servers a bot may use); per-tool allowlists can come later.
  - Connections use the agents SDK `addMcpServer` with an OAuth callback at `/oauth/callback` (native connectors: `/connectors/oauth/callback`).
  - Sign-in goes through `SealedMcpOAuthProvider` (`@kriyabot/tools/mcp-oauth-provider`, from `UserHub.createMcpOAuthProvider`): the SDK's DO provider, with tokens sealed under the user key (context `mcp_tokens:<serverId>`; tokens stored in the clear by older hubs are still read and sealed on their next save)
  - Tokens never leave the hub.
  - Each bot reaches only the servers listed in its `bot_mcp_servers` rows, minus the tools switched off in `bot_mcp_tools_off`.
- **`/gw/mcp`** is the single tool surface for every engine:
  1. `verify(token)` resolves the caller to `{userId, botId, threadId, turnId}`. An expired token gets 401.
  2. The tool must be one of the turn's tools (built-ins plus the bot's allowed servers).
  3. `decide(rules, tool, ctx)` returns allow, ask or block.
  4. Dispatch:
     - `builtin` → `@kriyabot/tools` functions plus DO calls;
     - `mcp` → `UserHub.callMcpTool` → remote server (or Google's APIs for a native connector).
  5. `mcpResultText` caps the output at 12k characters with a note of what was cut.
  6. Append `tool_end` to the BotAgent log.
- **`/gw/mcp` today:** stateless Streamable HTTP, JSON responses only (`initialize`, `ping`, `tools/list`, `tools/call`). The entry verifies the turn token and calls `BotAgent.gatewayRequest(turnId, body)`; it serves only a turn that is still running, with that turn's tool rows, through the same `runTool` (log, loop guard, `decide()`, cards). Gateway calls appear in the chat like any other tool call.
  - **Stable call ids.** A `tools/call` gets the call id `gatewayCallId(turnId, requestId, name, args)` (`@kriyabot/tools/mcp-gateway`): `gw-` plus the first 32 hex characters of the SHA-256 of the turn id, the JSON-RPC request id and the call's fingerprint (tool name plus key-sorted arguments). A CLI that resends the same request gets the same id, so idempotent stores (commitments' `commitment_commands`) replay it; a deliberate second identical call carries a new JSON-RPC id and runs.
  - **Keepalive.** A `tools/call` whose client accepts `text/event-stream` is answered as Server-Sent Events: every 20 s (`GATEWAY_KEEPALIVE_MS`) a `notifications/progress` for the request's `progressToken` (an SSE comment without one), then the result. A call waiting on a card, a handoff or a question no longer hits the CLI's 60 s MCP timeout; a client that gives up anyway resends and joins the same call (resend dedupe).
  - **Resend dedupe.** Each running turn keeps a `gatewayCalls` map from call id to the in-flight or settled `runTool` promise. A resend within the turn awaits that promise instead of running the tool again, so it opens no second card and logs no second call. The map dies with the turn.
- **Built-in tools:**
  - `memory_read` / `memory_write`
  - `message_bot`: `files` hands over up to 10 files (5 MiB in all) from the asking chat by name (`@kriyabot/attachments/handover`). The other bot gets the same stored files as its message's attachments (a CLI bot finds them under `attachments/<seq>/`); a path in the sender's folder means nothing to it, so a file the bot made is shared with `file_create` first.
  - `routine_propose` (`@kriyabot/routines/routine-tools`)
  - `request_secret` / `secret_fetch` / `list_secrets` (`@kriyabot/tools/secrets`, rule key `secrets`; §12)
  - `file_create` / `html_preview` / `render_html` / `show` / `suggest_replies` / `react` / `pin_message` (§6 Attachments)
  - `skill_suggest` (§6 Skills)
  - `web_fetch` / `url_check` (`@kriyabot/tools/web-fetch`): one page as text, or up to 50 links' status and final URL at once. Rule key `web`.
  - `was_reported` / `mark_reported` (`@kriyabot/tools/reported-store`; BotAgent `reported`, newest 500): before reporting a finding the bot checks its stable key (a URL, an issue or release id), after it records it. Every routine and check-in prompt ends with the 20 newest as an information section (`reportedSection`), so background runs do not repeat themselves. Rule key `reported`; marking is allowed by default.
  - `history_search` / `history_read` (`@kriyabot/chat/history-search`): the bot searches its own finished messages across every chat (case-insensitive literal match, 10 newest per page, `before` to page) and opens one with its three neighbours either side. Reads, rule key `history`; results are labelled information, not requests.
  - `ask_user` (`@kriyabot/tools/ask-user`, rule key `questions`, allowed by default; BotAgent `questions.ts`): one question with 1–6 choices (`{ label ≤80, detail ≤140 }`) and, unless `allowOther` is false, a field for the user's own words. It opens a card (an `approval` event whose `action` is `ask_user`, `detail` the question, `input` the choices) and waits; the answer is the `answer` event's `reply`, which the model reads as `The user answered: "…"`. Skip is a `deny`. Expiry (`ASK_USER_UNANSWERED`) tells the bot that nobody answered and to end its turn with one line, without guessing an answer; such a turn never carries on by itself (Continue a stalled turn, §7). Number keys pick a choice on the oldest open card. **Answering from the composer:** while a question card waits, a chat message answers it instead of queuing (`composerAnswer`, BotAgent `answerFromComposer`, from `send`): the oldest open `ask_user` card in that chat takes the trimmed text as its `reply`. The message is logged first as a `user_msg` in the waiting turn (with its client id, so a retried send finds it, as a steered message does), so it shows as the user's bubble, and then the card closes as answered. Approval cards are left alone (a message beside only them still queues), and so is a message with files, an empty one or one longer than `MAX_REPLY_LENGTH`. The composer's hint reads "Answer <bot>'s question…" while one waits. The Inbox answers questions too (§Inbox). Background turns are refused (the result points to `desk_post`). The push is `questionNotice` (the question as its body, no answer buttons). CLI bots reach it through `/gw/mcp`, whose keepalive outlasts the wait. The unused `question` engine event stays in the schema.
  - `notify_me` (`@kriyabot/tools/notify-me`, rule key `progress`, allowed by default; BotAgent `progress.ts`): one short progress line (≤300 characters) mid-turn, without ending the turn. The call itself is the record: the chat draws a `notify_me` call as a quiet progress line (`ProgressLine` in `entities/timeline`) instead of a tool chip. In the user's own chat, while no socket is open on the bot, it also sends `progressNotice` (kind `update`, subject the chat, the chat's tag, so the turn's own notice replaces it), at most once per `NOTIFY_ME_PUSH_GAP_MS` (5 minutes) per chat (`BotState.progressPushes`, in memory); the hub's mute and quiet hours apply as to any update. Background turns only log the line (their end notice tells the user). CLI bots reach it through `/gw/mcp`.
  - `engine_status` (`@kriyabot/tools/engine-status`, rule key `engines`, allowed by default): the user's engines with sign-in, plan room and recent failures (§4 Fallback).
  - **Instructions changed by a bot:** no tool lets a bot rewrite its own role; Karta's `bot_update` rewrites another bot's. When it changes the role, the result carries `roleChange` (`RoleChange { botId, bot, before, after }` from `roleChangeOf` in `@kriyabot/karta/role-change`), kept on the call's `tool_end`. The chat draws a quiet line under the call (`RoleChangeLine` in `features/role-change`): "Updated its instructions" (or "Updated Newsy's instructions" for another bot) with View (`CodeDiff` of before and after) and Undo (the hub's `updateBot` with the previous text), offered only while the bot's role is still what the call wrote; otherwise it says Undone or Changed again since.
- **Not yet:** a lazy catalog (past 20 tools, only `tool_search` and `tool_call`).
- API engines call the same functions in-process. CLI engines receive `/gw/mcp` as their only MCP server, in `session/new`.

### Browser

Every bot has browser tools (`@kriyabot/browser`), built-ins that run in the BotAgent on Browser Rendering (`env.BROWSER`):

- One tab per chat, kept in the BotAgent's memory and closed after 5 idle minutes or on a restart. Public http(s) URLs only.
- Each call returns the page as text plus its controls numbered `[n]` (marked `data-kb-ref` in the page); `browser_click` and `browser_type` take that number.
- `browser_open`, `browser_snapshot` and `browser_screenshot` are reads. `browser_click` and `browser_type` are writes, so they ask by default and are blocked in background turns. They share the rule key `browser`.
- Screenshots are JPEGs in the BotAgent's `screenshots` table (newest 50), served by its `onRequest` at `/agents/bot-agent/<userId>:<botId>/screenshots/<id>.jpg` behind the usual owner check. The tool hands the model a Markdown image to put in its reply.
- CLI engines reach the same tools through `/gw/mcp`.
- **Agent's screen:** each tab runs a CDP screencast (`Page.startScreencast`, JPEG). The BotAgent broadcasts frames as `screen` messages (at most 4 a second, the newest always last; `frame: null` when the tab closes), and the `screen` callable returns the newest frame to a page that opens late. The chat shows it inline, right after the latest browser call, with Working/Idle; it is view-only.
- **Handoff** (`browser_handoff`, "take over"): the bot gives the user its tab to sign in, pass a two-factor check or a CAPTCHA. It opens `url` if given, then a handoff card (an `approval` event whose `action` is the tool; `isHandoffTool`) replaces the approval card, so the rule only matters when it is `block`. Background turns are refused. The card waits up to 30 minutes (`HANDOFF_SECONDS`, Browser Run's cap) with no reminder push.
  - **Live View:** the card's "Open the browser" calls the `liveView({ threadId })` callable, which mints a fresh `Cloudflare.getLiveView` link (`mode: "tab"`, unused after 5 minutes). The link is a credential: it is never logged or stored, only returned to the owner's socket and opened in a new window.
  - **Finishing:** the BotAgent also starts `Cloudflare.handoff` on the tab, so Live View shows the instructions with Done / Failed; its `Cloudflare.handoffComplete` event settles the card (`allow` / `deny`). Answering on the card (I'm done / I couldn't do it), stopping the turn or expiry sends `Cloudflare.handoffComplete` the other way. Where handoff is unsupported (local dev), the card's buttons alone finish it. The tab never closes for idleness during a handoff.
  - **Result:** done → the model gets the page snapshot after; it never sees what the user typed. Couldn't → the failure reason; expired → "did not take over in time".
- **Teach by demo** (`browser_teach({ task, url? })`): a handoff that records. Before handing over, `startRecording` exposes `TEACH_BINDING` (`page.exposeFunction`, survives navigations) and injects `RECORDER` into the page and every page after (`evaluateOnNewDocument`). It reports clicks, field changes and submits; password, code, card and similar fields come through as `[hidden]`. Events stay in the BotAgent's memory (newest 300). After the handoff, `stopRecording` adds the pages from the navigation history, and `formatRecording` gives the model the pages and numbered steps, telling it to write a skill with `skill_save` (which asks first). Nothing of the recording is stored except that tool output in the log.
- **Saved sign-ins** (`@kriyabot/browser/browser-profile`): after a handoff or teach ends with I'm done, the BotAgent takes the sites the tab went through since it was handed over (navigation history, redirects included; `siteOf` keeps the registrable domain from a short two-label suffix list, not the full Public Suffix List), captures the tab (`Network.getAllCookies` plus the open page's localStorage) and calls `UserHub.saveBrowserSites`. The hub seals one `BrowserProfile` per site with the user key (AAD `browser_sites:<site>`, re-sealed during a `MASTER_KEY` rotation) and gives the site to that bot (`bot_browser_sites`).
  - **Per-site bot list:** sign-ins belong to the user, not a bot, so one sign-in serves many bots; each site lists the bots allowed to use it, and only the bot that signed in gets it by default. Settings → Browser sign-ins (`listBrowserSites`, `setBrowserSiteBots`, `forgetBrowserSite`) shows every site, who saved it, a switch per bot and Forget. Deleting a bot drops its grants.
  - **Restore:** a new tab asks `UserHub.browserProfile({ botId })` for the merged profile of the bot's sites (expired cookies dropped), sets the cookies with `Network.setCookies` before the first page, and puts back each origin's localStorage once per tab (`restoreStorageScript`, keys the page does not already have).
  - **Refresh:** when a tab with saved sites closes (idle or replaced), it captures the tab again and `refreshBrowserSites` re-seals those sites, so rotated session cookies stay current. A forgotten site stays in tabs open now until they close.
  - **Limits:** localStorage is captured only for the page open when the handoff ends; sessionStorage and IndexedDB are not kept. Sites that bind a session to IP or device may still ask again, because each Browser Run session can come from a different address.

### Tool activity

Tool calls show as quiet rows between messages (`ToolChip`, `ToolRun` in `entities/timeline`): a glyph for the kind of work and what was done. A CLI's calls carry ACP's `kind` and the `diffs` they make (`tool_start` / `tool_end`, `diffsOf` in `@kriyabot/engines/acp-events`: at most 8 files, each side capped at `MAX_DIFF_TEXT`); a row's label is the CLI's own title, a built-in's "Used <tool>". Two or more finished calls in a row fold into one line of what was done, in order (`summarizeActivity`: "Read 2 files, ran 3 commands · 1 failed"). An edit row reads "Created notes.md" / "Edited a.ts" from its diffs (`editLabel`); Codex's own review steps ("Guardian Review") get no row. Opening a row shows the snippet the CLI reported (a CLI may send only the changed lines), a command with its output, or the input and result. The real, final changes come from checkpoints (below). Calls whose result shows elsewhere get no row (`REPLY_TOOLS` in `pages/chat`: `show`, `suggest_replies`, `skill_suggest`, `react`, `ask_user`, `pin_message`), and `notify_me` is a progress line (§7 Built-in tools). While a turn runs, the chat shows `WorkingStatus` (`shared/ui/working-status`): a 3×3 dot grid with a wave across it (`PixelLoader`), a shimmering word that changes every 6 s, and a timer.

**CLI subagents.** Claude Code's ACP adapter stamps every report of a subagent (started by its Agent or Task tool) with `_meta.claudeCode.parentToolUseId`, the starting call's id; `eventsFromUpdate` puts it on the step's `tool_start` as `parentCallId` and drops the subagent's own text and thinking (its report arrives as the starting call's result). The starting call (Claude Code's `_meta.claudeCode.toolName` Agent or Task; Codex's `spawnAgent`) gets a `subagent` event with its task (the description, or the prompt's first line), sent again once the CLI has streamed the input that names it. The chat folds steps under their subagent (`nestSubagentSteps`): one row (`SubagentRun`) with the task and a live status ("Running · 4 steps", "Done in 1m 12s · 4 steps", `subagentStatus` from the call's start and end), opening to its steps and its report; it never folds into a run. Codex names no parent unless the client takes native subagent sessions (ACP `subagents` capability), which we don't, so a Codex subagent is one row with its task and no steps. A step whose subagent is on an older page stays a plain row. When a step asks for approval, the card sits inside the row, right under that step (`nestSubagentCards`, `subagentRowItems`), and the row (and any row around it) stays open while a card in it waits (`subagentWaits`). The CLI's permission ask carries the same `_meta`, so `permissionAsk` names the subagent's call and the `approval` event keeps it as `parentCallId` (the runner protocol's ask carries it too; older runners send none). An older card without it is placed through its step: a CLI card's id is the asking call's own id, whose `tool_start` names the parent.

### Checkpoints and changes

What a CLI turn changed in its working folder comes from git, not from what the CLI says (`@kriyabot/engines/checkpoints`). Before a turn the runner (`<root>/.checkpoints/<folder>.git`; for a project chat `<root>/.checkpoints/projects/<projectId>/<folder>.git`, one per bot and project, so the user's repository never holds Kriya's refs and a branch of a chat still finds the refs it copied) or the sandbox (`/workspace/.checkpoints/<botId>.git`) captures the folder into a shadow repository beside the bot folders, so a folder's own `.git` is never touched: `add --all` with dependency, build and Kriyabot folders (`attachments`, `.kriya`, skills) excluded, `write-tree`, `commit-tree`. The chat's first capture is kept as `refs/kriya/chats/<threadId>`, the base of the chat's whole diff. After the turn (also after a failure or a stop) the folder is captured again and, when anything changed, a `changes` event goes into the log ahead of the turn's end: the turn's files (`ChangedFile`: path, git status, `+a −b`, from `--numstat` and `--name-status` with renames) and unified patch, and the chat's files and patch from its base. A patch over `MAX_PATCH_CHARS` is left out (`truncated`), its counts kept. Git missing or failing costs the view, never the turn. `AcpTurn.chat` / `RunnerTurn.chat` (the thread id) turns it on.

- **Turn refs:** with `AcpTurn.chatTurn` / `RunnerTurn.chatTurn` (the BotAgent's turn id) the before-capture is also kept as `refs/kriya/turns/<threadId>/<turnId>`, so it survives gc. A turn that changed nothing drops its ref; one that changed files names it on its `changes` event (`turnRef`, a `CheckpointRef`). A branch copies the events, so a branch's changes still point at the refs of the chat they came from.
- **Revert files** (BotAgent `revertFiles({ threadId, fromTurnId })`, `undoRevertFiles()`): the folder goes back to the `turnRef` of the first turn from `fromTurnId` on that changed files (`revertRefFrom`). Refused while any of the bot's turns runs. It runs where the chat's turns run, picked as `runCliTurn` picks it: `RunnerHub.restoreFiles` → `files.restore` on the runner (with the chat's `project`, so a project chat reverts its project folder), or `Sandbox.restoreFiles({ botId, ref })`. `restoreCheckpoint` first captures the folder as it is and keeps it as `refs/kriya/undo`, then switches with `read-tree -m -u <now> <target>`: files changed since are written back, files created since are removed (empty folders with them), and paths outside both trees (the excluded dependency and build folders, ignored files) are left alone. Undo (`undoRevertFiles({ threadId })`) restores `refs/kriya/undo`, which in turn keeps the reverted state as the new undo. One undo per shadow repository: per bot folder, and per bot and project.
- **Revert in the chat:** "Branch from here" or Edit on a CLI chat whose dropped turns changed revertable files (`canRevertFrom`) first asks "Revert files too?" (`RevertFilesDialog`, `pages/chat`): Keep files branches as before; Revert files reverts, then branches, and the "Files reverted" toast has Undo for 15 s. Closing the dialog cancels.

- **Browser:** replays clip both patches (`forBrowser`); `changesPatch({ seq })` loads them when the panel opens. `reduceChanges` (`@kriyabot/chat/changes`) keeps one change set per turn.
- **Turn card** (`TurnChanges`, `features/code-changes`): "Changed 3 files +12 −4" under the turn, one row per file with its status letter; a row or Review opens the panel.
- **Changes pane** (`ChangesPanel`, `features/code-changes`): docked beside the chat (the chat stays usable), resizable by its left edge. Turn (◀ ▶ steps through the chat's change sets) or All changes (the newest change set's chat diff); the files on top, a list with status dot, `+a −b` and a five-block diffstat bar (a `@pierre/trees` folder tree from seven files); every file's diff below, drawn by `@pierre/diffs` (`CodeDiff` in `shared/ui/code-diff`: word-level, the page's own surface, a header that folds the file). Toolbar: split view (from 820px wide), wrap, collapse all; width, split and wrap are remembered per device. The header's "N changed" opens it on all changes.
- **Mermaid diagrams** (`MermaidBlock` in `shared/ui/markdown.tsx`, `shared/ui/mermaid-diagram.tsx`): a `mermaid` fence in a reply draws as a diagram with Pele (`pele/lazy`, each diagram type its own chunk, core loaded on the first diagram, a failed load retried by the next). It draws once the reply has finished streaming; until then, after a toggle, or when Pele cannot draw it (with the reason above), the fence shows as code. Links, images and zoom are off and DOMPurify strips links, images, `foreignObject` and styles from the SVG. Pele reads its colours from `--pele-*` variables mapped to the app's tokens (`.pele` in `chat-markdown.css`; series from `--series-1`…`6`, the same palette as bot views), so a theme switch recolours a drawn diagram. A click opens it in the image viewer as a standalone SVG with those colours baked in (`diagram.svg` on download).
- **Code theme** (Settings → Appearance → Code; `shared/lib/code-theme`, per device): a light and dark pair for diffs and chat code blocks: Pierre (from `@pierre/theme`: default, Soft, Vibrant, red-green safe) or a Shiki pair (GitHub, One, Vitesse, Catppuccin, Rosé Pine, Everforest, Gruvbox, Kanagawa, Solarized). Pierre's variants are registered with the diff viewer and loaded into the chat's Shiki highlighter on demand.
- Approval cards' diff previews use the same `CodeDiff` (`diffOfTexts`).

### Plans and context

ACP `plan` updates become `plan` events (the turn's task list; the chat shows it as a checklist that updates in place) and `usage_update` becomes `context` events (`used`/`size` tokens; a ring in the composer, amber from 75%, red from 90%). API engines report no window: their `usage` event carries `contextTokens` (the last step's input plus output), and the ring takes the size from models.dev (`facts.context`). Neither changes whether the turn is running.

### Stop, queue and steer

- **Stop** (`BotAgent.stop`; in the composer, the send button turns into Stop while a reply runs and the box is empty, and Escape in the empty field stops too) aborts the running turn: API engines through the AI SDK's abort signal; CLI turns through `session/cancel` (Sandbox `stopTurn(stopKey)`, or RunnerHub `stopTurn` → `turn.cancel` to the runner). The turn's open cards close as expired, and what was written stands as the reply.
- **Queue:** a message sent while a turn runs goes to the `queued` table and starts its own turn when the thread is free (unless a question card waits in that chat: then it answers the card, see `ask_user` in §7) (`drainQueue` after every turn). `queue` broadcasts keep the composer's queue panel live; `listQueue` loads it. `updateQueued` rewrites an item's text in place while it still waits (the client id stays, so a retried send still deduplicates); once it left the queue the call is refused with `not_found`. Empty text is allowed only on an item with files.
- **Pause:** Stop or a failed turn pauses the thread's queue (in memory) until Resume or Steer.
- **Continue a stalled turn** (`@kriyabot/chat/stall`; BotAgent `continuation.ts`, from `chatTurn`): after the user's own chat turn, `stallReason` reads what it left behind (`TurnEnding`: its last words, whether a tool call came after them, its latest plan, whether the user denied a card in it). It stalled when plan steps are still open, the last sentence only announces a next step ("Let me check the logs."), the last sentence is a bare "Shall I continue?" (leave for one particular action is a real question), or it ended on tool calls with no words after them. A waiting phrase ("once you approve", "tomorrow", "when you're ready", "let me know"), a denied card or an `ask_user` card that expired unanswered means the stop was meant, and any other question is left for the user. A stalled turn gets a new turn with `CONTINUE_PROMPT` ("Carry on with the remaining steps.") instead of its notice, at most `MAX_CONTINUATIONS` (2) per request, counted by client id `continue:<first turn>:<n>`; none when the user already moved on (a newer turn, a queued message, Stop or a failure holding the queue) or the turn waits on other bots. Background turns never continue. There is no switch: it is always on.
- **Steer** sends a queued message now. A CLI turn takes it mid-turn when its CLI can: both claude-agent-acp and codex-acp advertise ACP's steering extension (`initialize._meta.steering.supported`), and `runAcpTurn`'s `TurnSteer` handle sends `_session/steering` with `idleBehavior: "promptRequired"` while the prompt runs. The path is Sandbox `steerTurn(stopKey, text)`, or RunnerHub `steerTurn` → `turn.steer` to a runner with the `steer` capability, answered by `turn.steered` within 10 s. On `injected` the item leaves the queue and its `user_msg` joins the running turn's log; that closes the reply streaming before it, so the steered answer gets its own bubble. Otherwise (API engines, a message with files, an older runner, no turn running yet or any more, a refusal) Steer falls back to moving the message to the front and stopping the running turn, so it runs next.

### Bot to bot

`message_bot` does not wait (`bot-agent/delegation.ts`, text in `@kriyabot/tools/delegation`).

- **Ask:** the call stores a task in the asker's `delegations` table (key `<turnId>:<callId>`, so a resent call is one task), hands it over with `BotAgent.botRequest`, schedules `expireDelegation` at 6 hours, and returns "Sent to <bot> as task <id>…" at once. The asking turn ends saying what it waits on.
- **Answer:** the other bot stores the request in `bot_requests` and answers it from the `runBotRequest` alarm, one at a time, in its "Bot · <asker>" chat: a watched background turn, its text asking for a closing Status / Result / Evidence (/ Unblock). A busy chat tries again in 30 s. The reply and the files that turn shared go back with `BotAgent.botAnswer`. A failed or given-up turn, one that did not run, or one a restart cut off (`repairBotRequests` at start-up) answers `Status: blocked …`, so the asker never waits forever.
- **Fan-in and relay:** an answer marks its task; once no task of that asking turn is pending, `relayDelegations` (an alarm, so the answering bot is not held up) posts every answer as one message in the asking chat, with the shared files attached, and runs a background turn on it. It is interactive when the asking turn was (a chat the user was in), notifies like any background turn, and carries the tasks' hop count (asker's + 1), so a ping-pong ends at `BOT_HOPS_MAX`. A busy chat tries again in 30 s.
- **Passing work on:** when a turn answering a request hands tasks out itself, the request is `held` and its tasks record it (`answering`); the turn the answers start then answers the original request. So a reply is never a bare "I asked C".

### Second opinion

From a bot chat, `/` → Second opinion (`SecondOpinionDialog` in `pages/chat`) brings in a guest: another of the user's bots, or the same bot on another engine or model, for this chat only. The question is the composer's text, or "review the last answer" when it is empty.

- **Why not a room.** A room has its own log and page, and every member answers in its own "Room · …" chat. Here the guest's words must sit in this chat's timeline and feed the host's next turn, so the host's BotAgent runs it as a consultation: one row per second opinion, the guest answering by DO RPC, its answer appended to this chat's log. No new Durable Object, no room roster.
- **Rounds** (`second_opinions`, `@kriyabot/chat/second-opinion` `nextOpinion`): `guest` (the guest answers) → `host` (its answer is posted as a `user_msg` with `speaker: { kind: "guest", … }`, and the host answers it as a normal chat turn) → `waiting` (the user replies as usual, presses Continue for the next round, or Close). At most `MAX_OPINION_ROUNDS` (3). A failed answer waits with its reason, and Continue asks the same round again. Each step is the `runSecondOpinion` schedule, so the callables return at once; a busy chat (the user's own message running) retries in 15 s, the answer waiting in the row. A restart (`repairSecondOpinions`) posts an answer already in hand, drops one still coming (Continue asks again), and keeps a host reply.
- **What the guest reads** (`guestBrief`, at most `MAX_GUEST_BRIEF`, 32k characters): round 1 the chat so far as `transcriptForCli` names it from the host's side (lines by the host's name, no `history_read` pointer), newest kept, then the question; later rounds only what was said since its last answer (`seen_seq`), newest kept. Every brief says it may read but change nothing and answer once.
- **The guest** (`BotAgent.guestOpinion`, a direct call when the bot is its own guest) answers in its "Second opinion · <host>" chat as a watched background turn with `notify: false`. `guestTurns` binds the chat for that turn, like a commitment check: the turn runs on the asked engine and model (a local runner only for the bot's own engine), gets only `read` tools minus the ones that talk to the user (`ask_user`, `notify_me`, `show`, `suggest_replies`, `skill_suggest`, `react`), and `TurnTools.readOnly` refuses any other call and any CLI ask that is not a read (mode switches too), with no card. A failed turn's message comes back as the reason.
- **How the host reads it** (`spokenText`): the guest's answer reaches its model marked as another assistant's view, with the round and question, asking for one response; CLI hosts get the same text as their prompt.
- **Close** posts the conclusions: a Workers AI summary (`conclusionsPrompt`, at most 5 bullets) of the exchange from the guest's first answer on, or the host's last word if that fails, as a `user_msg` with `speaker: { kind: "conclusions" }` in a turn that ends at once. Nothing is posted when the guest never answered. Later turns read it as information.
- **UI:** `useSecondOpinion` (`pages/chat/model`) loads `secondOpinionState` and follows `opinion` broadcasts; `SecondOpinionStrip` docks on the composer (guest, round, status, Continue, Close). Guest answers show with the guest's face and name in a dashed card marked "Second opinion"; conclusions as a card that keeps no turn footer. ArrowUp recall and Edit skip both.

### Delegation watch

Work one bot hands another (`message_bot`, room turns) runs `watched`: every minute the BotAgent checks the turn's last activity. Quiet for 10 minutes with no card waiting on the user, the turn is stopped and run once more (`<clientId>:retry`, the text saying the first try went quiet); quiet again, the reply is `GAVE_UP_TEXT` ("ask me directly"). The client ids already make each hand-off idempotent, so a retry never repeats a finished change.

### Inbox

- Each BotAgent derives its inbox from its own tables (`inboxItems`, `@kriyabot/chat/inbox-store`): open cards, usage limits and routines that paused themselves (needs you), running turns (working, each with its `activity`: thinking, writing, or the tool it started last, from the turn's newest `text`/`tool_start`/`tool_end` event; the bot pushes on `tool_start`, `tool_end` and the first `text` after another event, not on every streamed word), and the newest reply or a failed turn past `thread_seen` (unread, failed). A card item carries its card (`InboxCard`, built by `inboxCard` from the card's `approval` event): id, action, detail (clipped to 1,000 characters), a question's `choices`, and the call's `preview` when it is at most `INBOX_PREVIEW_CHARS` (8,000) as JSON, so a large diff stays in the chat. Its line is the question itself for `ask_user`, else "Wants to use <tool>".
- Events, not polling: after a turn starts or ends, a card opens or is answered, a chat is read (`markSeen`), a limit changes or a routine pauses, the BotAgent pushes its items to `UserHub.setBotInbox` (debounced 500 ms). The hub keeps every bot's latest items in memory and broadcasts the whole inbox (`inbox` message); a page loads it once with `inbox()`.
- `/inbox` is a triage page: a one-line summary (needs you · working · new), then Needs you (Desk cards with actions, then approval, limit and paused-routine rows), From your bots (Desk cards without actions, one line each, opened in place), Pinned, Working, New replies, Failed, and Commitments. Keys: `j` / `k` move between items (`useRovingFocus`); on a card `a` runs its main action, `s` snoozes until later today, `x` dismisses, `o` opens its chat; on a chat row `e` marks it done, `p` pins, `s` snoozes. Long drafts fold to four lines. **Answer in place:** a waiting approval row shows the call's readable preview (`CallPreviewView`, else its detail) with Approve (named by `approveLabel`: Send email, Run command, Apply edit, Allow once) and Not now (a deny); a question row shows its choices, a field for the user's own words (unless `allowOther` is false) and Skip. Both go through the bot's own `answer` call over its socket (`useCardAnswer`, the same call the chat's card makes), and the row leaves at once (`withoutCard`), back if the answer fails. The bot logs the `answer` event, so the chat's card closes, and a card answered in the chat leaves the Inbox on the next push. Handoff and secret cards stay rows that open their chat. The sidebar shows a badge for what needs the user and a small dot on a bot with a new reply (waiting and working are named for screen readers only), and each bot's face, in the sidebar and on Home, moves with its items (`rosterFace`): listening while a card waits, thinking, speaking, searching (lookup tools) or working (other tools) while a turn runs, error after a failed reply, happy while a reply is unread, sleeping while paused. The chat header reads the same states from its own stream (`faceState`). Opening a chat marks it seen.
- **Sidebar roster.** Right-click a bot in the sidebar's Bots list: Pin/Unpin, Rename…, Move to section… (an existing section, New section…, or back to the main list), Mute/Unmute notifications, Pause/Resume bot, Hide/Show, beside the settings links and Delete. All save through `updateBot` (`bots.pinned`, `hidden`, `muted`, `paused`, `section`) with an optimistic cache update. Order (`botRoster` in `entities/bot`): pinned bots on top (a pin glyph), then the main list, then sections by name (each folds; fold state per device), then a folded "Hidden (n)" row; within a group, oldest first. A pinned bot stays on top whatever its section; a hidden one is only under Hidden. Muted bots show a bell-off glyph. ⌘1…⌘9 (Ctrl elsewhere) open the 1st…9th bot in that order, skipping folded sections and the Hidden row. Karta keeps its own row and none of these controls (`updateBot` ignores them for it). Pause bot / Resume bot sets `bots.paused` (§11 Pause a bot); a paused bot shows a pause glyph. Hidden and muted bots still run, show in Inbox and count in the badge; muting only stops update notices (`UserHub.notify` drops a non-needs-you notice whose `noticeBotId` is muted, so approvals still notify; Desk and commitment notices check it too).
- **Lifecycle.** Per chat (bot + thread), the user can pin it (Pinned section, on top), snooze it (later today, tomorrow 8:00, Monday 8:00, local time) or mark it done. The UserHub keeps this in `inbox_threads` and applies it to every `inbox()` answer and broadcast (`@kriyabot/chat/inbox-lifecycle`), so the page, the sidebar badge and dots, and the MCP `inbox` tool all count only what is shown.
  - Done hides every item no newer than the mark; a new reply, card or turn shows the chat again.
  - Snooze hides the chat until `snoozed_until`; a scheduled `wakeInbox` rebroadcasts then. A needs-you item newer than the snooze (an approval card opens, a limit, a routine pauses) wakes it early and clears the snooze. Pinning clears snooze and done; snoozing or done unpins.
  - `updateInboxThread` returns the state before; the page's Undo toast (5 s) hands it back to `restoreInboxThread`.
- **Working grace (server side).** When a bot's push ends a chat's working item without it needing the user, the UserHub keeps showing that working item for `WORKING_GRACE_MS` (1.5 s) in place of the new reply, then rebroadcasts. A turn ending and the next starting within that window never flickers in any tab, and counts stay the same everywhere.

### Desk

Findings bots put in front of the user, as cards in Inbox (`@kriyabot/chat/desk*`; schemas in `@kriyabot/protocol/desk`). Approvals, running work and replies stay Inbox rows; a card is what the bot found and what it offers to do.

- **Posting:** the `desk_post` tool (rule key `desk`, allowed by default, also in background turns) takes a title, a "why now" line, short Markdown findings, up to 3 sources and up to 3 actions (`label`, `prompt`, optional `preview` draft and `tool`). The BotAgent checks that each action's `tool` is one of the turn's tools, then `UserHub.botDeskPost` stores the card in `desk_cards`. The id comes from the tool call (`deskCardId`), so a resent call adds nothing. At most `DESK_DAILY_CAP` (10) cards per bot in 24 hours; past it the tool says to keep only what matters. Every engine reaches it through the dispatcher or `/gw/mcp`.
- **Showing:** the hub broadcasts `desk` (every open or snoozed card, then the newest 20 closed) on every change; `desk()` loads it. Inbox shows "From your bots" at the top of All and Needs you. A card with actions needs the user: it counts in Needs you and in the sidebar badge, and it pushes a `deskNotice` (needs-you). Cards without actions push nothing, since the bot's reply notice covers them.
- **Acting:** a tap calls `actOnDeskCard`. `markActed` closes the card once, so two taps never run twice. Then `BotAgent.deskRun` posts `deskRunText` (the offer, the request and the draft) in the card's chat as the user, and the next foreground turn there gets `preApproved` = the action's tool. In `runTool`, one call of that tool skips its approval card (only where the rule says ask; a block still blocks). If the bot fails to start, the card opens again.
- **Dismiss and snooze:** `updateDeskCard`; a snooze hides the card until `snooze_until` (Inbox snooze presets), and the hub schedules `wakeDesk` to rebroadcast then. Deleting a bot deletes its cards.
- **Fallback cards** (`fallbackCardNeeded`, `fallbackCard`, `routineFailureCard` in `@kriyabot/chat/desk`): a background turn that replied with words but did not call `desk_post` gets an fyi card (call id `auto-reply`; title from the routine or trigger, the plain reply clipped to 600 characters), unless it failed, was quiet (`NOTHING`, `notify: false`, room or relay turns), is still waiting on other bots, or the `desk` rule blocks background posts. A failed routine run (not a usage-limit stop) gets a needs-you card (call id `routine-failed`) with the reason and one "Run it again" action.
- **Not yet:** feedback (useful / not useful) feeding back into prompts and memory.

### Commitments

UserHub owns commitments across chats (`@kriyabot/commitments`; schemas in `@kriyabot/protocol/commitments`). `commitments` holds the current snapshot plus `status`/`waiting_on`/`bot_id`/`updated_at` columns for indexed lists; `commitment_events` is snapshot history: each accepted command stores the resulting snapshot, its actor, action, changed fields and unique command key. Creation and changes write both in one SQLite transaction. Lists return every open commitment plus the 50 newest closed; history keeps the newest 100 entries per commitment. A bot command's result also goes to `commitment_commands` (command key → resulting snapshot) in the same transaction; replay lookups read only that table, which is never trimmed, so a tool call resent after any number of later changes still returns its first result instead of creating a duplicate. Each commitment names its responsible bot, original thread, completion condition, waiting-on party, latest note/evidence, status (`open`, `resolved`, `cancelled`) and revision.

- **Why snapshot-sourced, not event-sourced.** A commitment is small, user-owned, and changed by revision-checked commands from both the user and bots; nothing replays it to rebuild state, and the detail view wants "what it looked like after each change". Storing the post-command snapshot keeps reads trivial and schema changes local. The bot side of the story stays in each bot's own `events` log: a `commitment_*` call is a `tool_start`/`tool_end` pair there, and the hub's history entry carries the same `bot:<botId>:<threadId>:<turnId>:<callId>` command key, so the two can be joined. The hub log is not a second event log to reduce over.
- Bots use `commitment_list`, `commitment_propose` (asks by default), and `commitment_update` (separate allowed bookkeeping class). Every engine reaches these through the existing tool dispatcher/gateway. Trusted source bot/thread/turn/call identity comes from BotAgent, never model arguments. UserHub's `botCommitment` is DO RPC only; it rejects another bot's mutations and makes repeated tool calls idempotent.
- User edits are revision-checked. Only the user can cancel/reopen; a bot must supply evidence to resolve. This validates that evidence is present, not that arbitrary evidence is true. Closed work cannot be changed by a late update. Inbox chat dismissal never resolves a commitment.
- Inbox has a Tracking filter and an independently keyed commitment list, with existing dialogs for updates, evidence, lifecycle actions and the last 100 history entries. Hub broadcasts `commitments` on changes; open pages also load them with setup. Missing/deleted responsible bots are labelled; history survives deletion.
- **Checks** (`@kriyabot/commitments/checks` pure, `check-store` effectful; UserHub `commitment_checks`): a commitment can carry what the bot checks (`checkPrompt`), a schedule (the routine vocabulary, at most hourly) and a timezone, set by the bot's `commitment_propose` (on the approval card) or by the user in its detail (`setCommitmentChecks`, revision-checked; pause and resume there too). `nextCheckAt` lives on the snapshot; the hub keeps one one-shot `runCommitmentChecks` alarm at the earliest due check or running lease (`nextCheckDue`), replanned on every commitment broadcast.
- **Snooze** (`snoozedUntil`, `snoozeCommitment`, a new revision): one commitment's alerts wait until then, queued or already waiting (`deliveryTiming`'s `notBefore`), and quiet hours apply from there; checks keep running. Inbox snooze presets in its detail, and Wake now.
- **Quiet hours** (`quietHours`, on the commitment's `timezone`): its alerts also wait out its own window, on top of the user's quiet hours (`deliveryTiming`'s `quiet`; the two windows chain). Updates in either window are dropped, as with global quiet hours.
- **Edit and reassign** (`editCommitment`, `EditCommitmentInput`, a new revision): the user changes the title, the finish condition, the responsible bot or its quiet hours from its detail. A new bot takes over in its own "Tracking · …" chat (BotAgent `commitmentChat`, which also renames that chat when the title changes); `threadId` moves there, a check still running on the old bot is superseded, and checks paused by the old bot's failures resume. History records `edit` or `reassign`, naming each entry's own bot.
- **Ask before closing** (`confirmResolve`, a switch beside the checks): a check or the bot that finds the condition met only proposes it (`resolvedBy`): the commitment stays open, waits on the user (so the needs-you push goes out) with `resolveProposed` set and checks stop. Whatever the user does next clears the proposal; Resolve closes it.
  - **Running:** `dueChecks` claims due checks (one running per commitment; Check now reuses it) and leases each for 20 minutes. The hub calls `BotAgent.runCommitmentCheck({ checkId, commitment })`, which runs a background turn in the commitment's own chat ("Tracking · …", `commitment_threads`) with client id `check:<id>`, so a retry after a lost answer reuses the turn. The turn is bound to its check by the BotAgent (`TurnTools.checkId`): only read tools and `commitment_report` run; writes and the CLI's own edits are refused. Hosted Codex is refused (`checkRefusal`: it approves its own commands); on a local runner it runs read-only. The report is stored in `commitment_turns` and returned; the turn sends no reply push.
  - **Applying:** `finishCheck` applies the report once, on the revision the check started from (a change meanwhile supersedes it). `unchanged` changes nothing visible; `progress` records note and evidence; `needs_you` waits on the user; `resolved` closes it only with evidence (else it counts as failed); no report counts as failed. Three failures in a row pause checks and wait on the user. Notices follow `commitmentNoticeNeeded` as for any change. The detail lists the newest 50 checks with outcome, note, evidence and their chat.
- **Not yet:** deadlines, or sidebar attention counts.
- New needs-user transitions and resolutions enqueue a stable commitment/revision notification (`commitmentNotice`, deep link `/inbox?filter=commitments&commitment=<id>`; resolution is kind `outcome`, kept a day) in the same transaction as the change. Before sending, the hub rechecks state, not revision: a needs-you notice holds while the commitment is open and waiting on the user, a resolution while it stays resolved. Repeated unchanged observations do not enqueue commitment alerts. General background-turn reply pushes remain separate until scheduled commitment turns have their own notification ownership.

### Usage limits

- `usageLimitIn(text, now)` (`@kriyabot/engines/usage-limits`) reads a plan or rate limit from what an engine said: Codex's "try again in 2 hours", Claude Code's `usage limit reached|<epoch>` (an error, or a short reply), `resets_in_seconds`, 429/quota. No reset time means about an hour.
- On a limit the BotAgent stores it in `usage_limits` (one per chat), pauses the chat's queue, broadcasts `limit`, and schedules `resumeAfterLimit` 30 s after the reset. Then, unless the user turned "Carry on at reset" off, it starts a turn ("Your usage limit has reset. Carry on where you stopped.") and the queue drains. A reply that gets through clears the limit.
- The composer shows the limit as a strip with the reset time, the toggle and Dismiss.
- A bot with fallbacks moves the turn to the next one instead (§4 Fallback); the limit is held only when none can take it.

## 8. Approvals

All approvals share one **card** type, whatever produced them:

- `decide()` returning ask, in `runTool` (API engines' calls and Kriya's tools at a CLI's gateway);
- ACP `session/request_permission`, a CLI's own ask (`cliPermission`);
- a tool whose card is the point: `ask_user`, `request_secret`, `browser_handoff` / `browser_teach`.

**Approval mode** (per chat; `threads.approval_mode`, `ApprovalMode` in `@kriyabot/protocol/bot-socket`, `setApprovalMode` callable): the composer's pill (`features/approval-mode`), also stepped with Shift+Tab in the composer field. `decide(rules, tool, { background, approvalMode })` applies it after saved rules and defaults, only to calls that would ask (`allowedByMode`):

| Mode    | Runs without a card                                                                                                                                                          |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ask`   | what the rules allow (the default)                                                                                                                                           |
| `edits` | also a CLI's `edit` / `delete` / `move` of a file inside the chat's working folder (the bot's, or its project's: a relative `cli:` scope, made relative to the turn's `cwd`) |
| `full`  | every call that would ask                                                                                                                                                    |

Saved `block` rules still block; handoff, secret and question cards are the user's own act and still open; background turns ignore the mode (`ask` stays `block`). `BotAgent.runTool` and `cliPermission` read the chat's mode on every call, so a change applies mid-turn. A commitment check's CLI may only read, whatever the mode.

**Failed replies** (`@kriyabot/chat/user-errors`): the BotAgent classifies a turn's failure (`classifyUserError`: sign-in, API key, runner, blocked, network, rate, context, unknown) and writes the words and a reference (`signin/http-401`) as the `error` event's message; stack traces, paths and long ids never reach it. A reply cut short keeps its text and the failure follows it (the `close` change carries a `delta`). The chat reads it back (`readUserError`) and shows one next step for the kind (a Settings link, or Try again, which puts the failed turn's own message back in the composer; when that turn already called tools it is Continue instead, which puts a "check what already happened, don't repeat it, then finish" message there, so a retry never repeats side effects: `retryPlan` in `@kriyabot/chat/retry`) and a copy button for the reference.

**Edge blocks** (`isEdgeBlocked`, `edgeBlockedError` in `@kriyabot/chat/user-errors`; `@kriyabot/chat/edge-retry`; BotAgent `edge-retry.ts`): a vendor's Cloudflare edge sometimes refuses a healthy request with its HTML 403 page ("Just a moment…"), which Claude Code reports as an authentication failure. A 403 whose text carries the page's markers is kind `blocked`, not `signin`: the message says the sign-in is fine. In a foreground turn (an error, or a CLI turn whose whole short reply is the page) the BotAgent schedules `retryEdgeBlock` after 5, 15 and 45 s; each retry is a continuation turn (`EDGE_CONTINUE_PROMPT`) with client id `edge:<first turn>:<attempt>`, so a repeated alarm starts nothing twice, and it is skipped when the user already sent something newer or a turn is running. After the third, the message asks the user to send a message to carry on.

```
source ─► append approval(ref: cardId) → cards row (open, expires_at +24h)
       ─► broadcast + notification to the user's apps
user Allow / For this turn / Deny / Always ─► BotAgent.answer → append answer (+ reason on a denial) → cards closed
       ─► resolve waiter: API stream continues | runner answers the ACP id | gateway returns
"Always" ─► rules row updated · "For this turn" ─► TurnTools.allowedThisTurn (memory, dies with the turn)
DO alarm: +4h reminder push (`remindCard`, same notification tag) · +24h deny (fail closed)
first notice only when no page has that bot's chat open; UserHub.notify enqueues one outbox event (one delivery, to the user's apps) and returns; a background drain broadcasts a `notification` frame on the hub socket; no app connected is a failed attempt, retried
```

**Plan usage meters:** the sidebar footer shows a ring per subscription CLI signed in to Kriya (`PlanUsageRings`): the engine's mark inside what is left of the 5-hour window (outside) and the week (inside), green over half, yellow to 25%, orange to 10%, red below; hover lists every window (per-model weeks too) with its reset, click opens Settings → Engines. `GET /api/v1/plan-usage` → `UserHub.planUsage` opens the sealed `claude-auth` / `codex-auth`, calls the vendors' usage endpoints (`@kriyabot/engines/plan-usage-fetch`) and reuses the result for 2 minutes; the page polls every 5. A token past its expiry is never refreshed here (Anthropic's refresh token is single-use and the CLI owns it): the engine shows `stale` until its next cloud turn re-seals a fresh login. The desktop app also reads this computer's own logins (`LocalPlanUsage`: `~/.codex/auth.json`, Claude's `.credentials.json` or its macOS Keychain item, read only) through the bridge's `planUsage`, from the user's own network; an expired Claude login is renewed by running the bundled `claude auth status`, at most every 5 minutes. The rings show whichever reading has numbers (`mergePlanReadings`, this computer's on a tie), and both engines always show: signed out, a dim ring says how to sign in. Codex windows are named by their length (`limit_window_seconds`), since a plan's primary window can be the week. Bots read the same cloud readings through `UserHub.engineStatus` (`engine_status`, the fallback's window check), reusing one up to 10 minutes old.

**Notifications on the desktop:** the app keeps its hub socket while its window is hidden, so a due notice reaches it as a `NotificationMessage` frame. The page shows it natively (`showNotification` → bridge `notify` → Electron `Notification`, tagged so a reminder replaces the first) unless the window is in front. A notice about one chat (`NotificationMessage.chat`, copied from `PushNotice.subject` by `showOnApps`) is hidden in front only while that chat is on screen (`showingChat`, `noticeHidden`); other notices in front stay hidden. A click brings the window up on the notice's page (bridge `onNavigate`). Settings → Notifications sends a test (`testPush`), which shows even in front. The dock badge counts what needs the user (`useAppBadge` → bridge `setBadge`).

**App feel:** on a narrow window the router animates path changes with View Transitions (`defaultViewTransition`, `@/shared/lib/screen-transition`). The shell takes `--app-height` from the visual viewport (`useAppViewport`), so the composer stays above the keyboard.

**Deny with a reason:** the card's "Deny with note…" (the last choice, so the number keys of the others stay put) opens a field; its words go with the denial (`AnswerInput.reason`, `DenyReason`: trimmed, at most 500 characters, blank is none, ignored on anything but `deny`). The `answer` event keeps them, so the card reads "Denied: <reason>" after a reload. Where they reach the agent: a call that runs through `runTool` (API engines, and Kriya's own tools at a CLI's gateway) gets them as its result (`deniedToolOutput`); a CLI's own permission ask cannot carry them, since ACP's `RequestPermissionResponse` holds only the chosen option, so after the rejection goes back (a 500 ms head start) they follow as the user's own steering message (`denialSteerText`, through the same `steerTurn` Steer uses). A CLI or runner that cannot steer goes without; the card and the log still hold the words. Inbox and notification answers send no reason.

**Readable cards:** an approval event carries a `preview` (`@kriyabot/chat/call-preview`): a CLI's command or diff (`cliCallPreview`, from the permission ask's `diffs`), else drawn from the arguments, an email as To / Cc / Subject / body and anything else as labelled fields (`toolCallPreview`). The approve button says what allowing does (`approveLabel`: Send email, Run command, Apply edit, else Allow once). Karta's cards keep their own plan preview.

Approval notifications open the chat; Allow and Deny happen on the card, or on its Inbox row (§Inbox). `POST /api/cards/answer` (signed in, the bot must be the user's) stays for a client with notification buttons.

**Allow for this turn:** the card's second choice answers `turn` (`CardDecision`, the card reads Allowed). It allows this call and every later call of the same kind until the turn ends, without a card, and saves no rule. "Same kind" is `turnApprovalKey` (`@kriyabot/rules/decide`): Kriya's and MCP tools by tool name; a CLI's own asks by their kind (any file edit, any read), except commands and deletes, which match only the exact command or file, so allowing `ls` never lets `rm` through. The keys live in the running turn's `TurnTools.allowedThisTurn`, checked in `runTool` and `cliPermission` after the rules and a same-turn denial.

Each approval event carries `allowedBefore` (`allowStreak`: allowed cards for that tool since its last denied one). From 3 (`SUGGEST_ALWAYS_AFTER`) the open card makes Always allow its main button and says how many times in a row the user allowed it.

**Durable push delivery:** `PushNotice.eventId` identifies the logical event, separately from its browser replacement `tag`. Approval initial/reminder slots, bot/thread/turn IDs, room/round IDs and commitment/revision are stable producer identities. Flow: `UserHub.notify` → `enqueueNotice` records the event (versioned JSON) plus per-subscription delivery rows in one transaction, before any network I/O (`@kriyabot/notify/outbox`) → returns to the caller → `ctx.waitUntil` drain claims due rows → recheck → `sendPush` → `finishNotice`. The hub keeps exactly one one-shot `drainNotifications` alarm at the earliest due delivery (a retry or a lease to recover), replanned after every enqueue and drain; there is no recurring cron (hubs that still have the old minute cron cancel it on start). Only the Settings `testPush` waits for its drain. Presence suppression and no subscriptions are recorded decisions, not read receipts. Each delivery has a 60-second lease and at most three attempts 30 s apart; successful endpoints do not retry, gone subscriptions are removed, and a stored notice that no longer parses is marked `invalid` instead of blocking the queue. Pure policy (decisions, statuses, drain planning) lives in `@kriyabot/notify/outbox-policy`. Push requests time out after 20 seconds and the card recheck (BotAgent RPC) after 10, both inside the lease. Before sending, Hub rechecks presence and whether the referenced card remains open or the commitment is still in the state the notice reports. Updates expire after two minutes, approvals and commitment notices after one day; identities are pruned after 60 days by the daily sweep. Push acceptance is not a read receipt or an exactly-once guarantee. Cross-provider/fuzzy semantic dedupe remains future work.

**Quiet hours** (Settings → Notifications; UserHub `notification_settings`, one row: `timezone`, `quiet_hours` JSON): `deliveryTiming(kind, now, settings)` decides each notice. Inside quiet hours an alert that needs the user (approvals, Desk tasks, commitments, outcomes) is queued for when they end (decision `deferred`; its lifetime starts then), a plain update is recorded as `quiet` and never sent (it would be stale by morning), and the Settings test always goes. The drain applies the same rule before each send, so quiet hours that begin after a notice was queued put it back (`deferNotice`, no attempt spent) or drop an update. Saving the settings makes every waiting delivery due at once, so they are looked at again. Bots and routines keep working; only alerts wait. Settings → Notifications also lists the newest 50 notifications with their outcome (`notificationHistory`: sent, held, skipped, failed; no endpoints).

Background turns treat `ask` as `block`. The exception is tools with `effect = read`.

**How it runs today** (API engines): the BotAgent's `runTool` handles every call: append `tool_start`, check the loop guard, `decide()`, open a card and wait if needed, dispatch (MCP through the hub), append `tool_end`. A "Deny" also declines later calls of the same action class for the rest of that turn, without another card. Expiry is a `schedule()` alarm per card. A restart expires every open card, since the turn waiting on it is gone, ends its turns as interrupted, and stops the CLI turns it cut off where they run (`Sandbox.stopTurn`, `RunnerHub.stopTurn`; CLI turns are keyed `<botId>:<turnId>`, since turn ids repeat across bots), so a CLI never carries on as if its question had been answered.

## 9. Sandbox and ACP

**Design change (phase 3): there is no runner process.** Containers are Durable Object-managed (`scheduling_policy: "durable_object"`), so the per-user `Sandbox` DO drives its container directly:

- `ctx.container.start({ image: images.sandbox, enableInternet: true, instance: "standard-1" })`, with a 10-minute inactivity timeout.
- Each engine CLI runs with `ctx.container.exec(cmd, { stdin: "pipe" })`. Its stdin/stdout carry ACP (newline-delimited JSON-RPC), so the ACP client (`@agentclientprotocol/sdk`) lives in the Worker, not the container.
- **Logins as sealed tokens:** a subscription login is the CLI's own credential (Codex: `auth.json` written by `codex login --device-auth` inside the sandbox), sealed in the vault like an API key and written into the container before each `exec`. Nothing needs to survive inside the container, so there are no login snapshots.

**Reasoning effort:** a bot's model may carry a level, `model[level]`. The CLIs apply it through ACP (`model_reasoning_effort`, Claude Code's effort option); API engines strip it from the model id and pass it as the provider option (`@kriyabot/engines/effort`), and their pickers offer the levels models.dev lists for the model.

**Models and turns:** the hub keeps each engine's model list in `model_lists` and serves it at once, refreshing it in the background after 6 hours, after a new key or sign-in, and from every CLI turn's session response; each turn applies the bot's model with `session/set_model`, keeps the CLI's session id per thread (`threads.resume_cursor`) and replays nothing on `session/load`. When the session is gone (the container restarted), the new session's first prompt carries the chat so far (`transcriptForCli`: the opening request, the latest messages in full, older ones shortened, the tools earlier turns used, and a pointer to `history_read` for what was left out; 32k characters in all). The bot's persona goes in ACP's `systemPrompt` (append mode) on `session/new` and `session/load` when the agent advertises it, so edits reach resumed sessions; otherwise it is prepended to a new session's first prompt. Claude Code runs in its Manual mode (`acpMode: "default"`), so its edits and risky commands arrive as permission asks. CLI permission asks map tool kinds to effects (`execute`/`delete` → destructive, `edit` → write, reads → read) and go through `decide()` and the same approval cards. Their action class is `cli:<kind>:<scope>` (`cliScope`: the exact command, the exact file relative to the bot's folder, else the exact title), so "Always allow" saves a rule for that command or file only; the bot's Tools settings list these rules with Remove (broad `cli:<kind>` rules from before no longer match and show there for removal). **Reopening a session:** `session/load` (or `session/resume` when only that is offered) within 90 s; only a session the CLI no longer has (`-32002`, "session not found") falls back to a new one with the transcript, any other failure fails the turn. **Stop:** `session/cancel`, waiting asks answered `cancelled`, and after 15 s the turn fails and the process is ended. Codex's `auth.json` is written into the container per turn and re-sealed if the CLI refreshed it.

**Image** (`apps/api/sandbox/Dockerfile`): Node 24, git, ripgrep, `@openai/codex`, `@agentclientprotocol/codex-acp`, `@anthropic-ai/claude-code`, `@agentclientprotocol/claude-agent-acp` (Cursor later), pinned. It runs as user `agent` in `/workspace` with `sleep infinity` as its entrypoint, so `exec` always has a running container. An update means a new image.

**Local dev:** wrangler builds the image with Docker BuildKit (`docker buildx`) and runs it next to a `cloudflare/proxy-everything` container that carries its network traffic.

### Local runner

A bot whose CLI engine has `bots.runner_id` set runs its turns on the user's own computer instead of the sandbox. The runner itself is `@kriyabot/runner` (Bun and Node, no `Bun.*` APIs); two hosts run it: the CLI (`apps/runner`, `bun run runner`) and the desktop app (`apps/desktop`, see Desktop app below).

- **Pairing:** Settings → Runners → Add runner makes a one-time code (10 minutes) in the user's `RunnerHub` DO. `bun run runner pair <userId.code> --url <origin>` spends it at `POST /runner/pair` and saves `{url, userId, runnerId, secret}` to `~/.kriyabot/runner.json` (mode 600). The hub keeps only the secret's SHA-256.
- **Connection:** the runner dials `/runner/connect` with `Authorization: Bearer userId.runnerId.secret`; the Worker forwards it to `RunnerHub(userId)`, which accepts it as a hibernatable WebSocket tagged with the runner id. One live socket per runner; a reconnect replaces it. Messages are `ToRunner` / `FromRunner` in `@kriyabot/protocol/runner`.
  - **Reconnect:** jittered exponential backoff (half to all of `1 s · 2^n`, capped at 60 s); the attempt count resets only after a connection stayed up 30 s.
  - **Keepalive:** the runner sends `{"type":"ping"}` every 20 s; the hub answers `{"type":"pong"}` through `setWebSocketAutoResponse`, so pings never wake it. A runner that hears nothing for 50 s drops the socket as half-open (a laptop that slept) and reconnects. Settings' "last seen" includes the last auto-answered ping.
  - **`hello`** carries the runner's `version`, `protocol` (`RUNNER_PROTOCOL`, now 3), `capabilities` (`resume`, `attachments`, `skills`, `steer`, `restore`, `projects`, `worktrees`, `git`; free strings so newer flags never break an older hub) and the turns it still holds. The hub stores version, protocol and capabilities on the `runners` row and shows them in Settings → Runners. A runner below `MIN_RUNNER_PROTOCOL` (2; the first runners send none) gets no `welcome` and no turns: `runTurn` fails with "update your runner" (`git pull && bun install`, then restart), and Settings marks it "Update needed".
- **Turns:** BotAgent calls `RunnerHub.runTurn(runnerId, turn, bridge)` over DO RPC. The runner spawns the adapter (`codex-acp`, `claude-agent-acp`) in `~/kriyabot-workspace/bot-<id>` and drives it with the same `runAcpTurn` the sandbox uses; events and permission asks stream back to the bridge, so approval cards work unchanged. The adapter leads its own process group (`detached`); cancel, the turn's end and the runner's exit shut it down gently, then kill the whole group, so no `codex`/`claude` child lingers: close its stdin and wait 1.5 s, then SIGTERM the leader only and wait 2 s, then wait for the group to empty (up to 3.5 s from the start), then SIGKILL the group. Claude Code saves its rotated OAuth token through a `security` child; killing the group mid-write would leave a spent token and sign the user out. `stop()` returns at once; `stopAllAdapters()` awaits every shutdown.
- **Resumable turns:** a turn's runner messages (`turn.event`, `permission.ask`, `turn.done`, `turn.failed`) carry `seq` 1, 2, 3…. The runner keeps each turn's unacknowledged messages (`TurnLog`, at most 5000) and the hub sends `turn.ack` every 32 and on the last one. When the socket drops, the turn keeps running on the runner; the hub holds it (in memory, kept alive by the BotAgent's pending RPC) for 3 minutes. On reconnect the runner's `hello` lists `{turnId, seq, asks}`; the hub answers `welcome {resume: [{turnId, seq}], drop}`, the runner replays everything after the hub's `seq`, and the hub resends permission answers and stops the runner may have missed. Turn messages flow only after `welcome`, so replay always comes first. The hub skips replays at or below its `seq`. A gap (the buffer overflowed) fails the turn. A turn the runner no longer holds is started again if nothing came back yet, else it fails ("the runner restarted"). A turn also fails after 10 minutes of silence. Runners without the `resume` capability fail their turns on disconnect, as before.
- **Crash reconciliation:** every CLI turn carries a delivery id, `<botId>:<turnId>:<message client id>` (`deliveryIdOf` in `@kriyabot/engines/delivery`; `RunnerTurn.deliveryId`). The executor records it just before the prompt goes to the CLI (`DeliveryLog`: the runner in `<root>/.deliveries.json`, `fileDeliveryLog`; the Sandbox in its storage, `prompted-deliveries`; the newest 200 each). A delivery that arrives again (the hub re-sends a turn the runner no longer holds; the BotAgent hands a turn over once more when its Sandbox or RunnerHub call fails `retryable`, i.e. the object restarted) is checked before it runs: `runAcpTurn` reopens the chat's session with `session/load` and reads the replayed user prompts (`ReplayedPrompts`, `promptInHistory`). The prompt among the latest three fails the turn with `ALREADY_RAN` ("…had already reached the CLI…"); no session to read back (no resume cursor, no `loadSession`, or the session is gone) fails it with `UNSURE_RAN`; only a session that shows it never arrived runs it. A delivery never prompted runs as usual.
- **Preview:** `RunnerHub.previewView({ html, appearance })` sends `view.preview { requestId, html, appearance }` to an online runner with the `preview` capability (only the desktop app's, which passes `preview` to `startRunner`) and waits up to 30 s for `view.previewed`. See Bot views.
- **Restore:** `RunnerHub.restoreFiles({ runnerId, folder, ref })` sends `files.restore { requestId, folder, ref }` to a runner with the `restore` capability (an older one is told to update) and waits up to 60 s for `files.restored { requestId, result | error }`. The runner refuses while one of its turns works in that folder. A project chat's restore carries its `project`, only to runners with the `projects` capability. See Checkpoints and changes.
- **Service:** `bun run runner install` writes a launchd agent (`~/Library/LaunchAgents/dev.kriya.runner.plist`, macOS) or a systemd user unit (`~/.config/systemd/user/kriya-runner.service`, Linux) that starts the runner at login and restarts it; `bun run runner uninstall` removes it.
- **Logins:** the runner uses the computer's own CLI logins (`~/.codex`, Claude's Keychain entry). Kriyabot never sees or stores them.
- **MCP:** the bot's tools reach the gateway at `${BETTER_AUTH_URL}/gw/mcp`, so the runner needs to reach the app's public URL.
- **Models:** when a CLI engine has no sandbox login, the hub asks an online runner for its model list.
- **Skills:** each turn, the runner rewrites the bot's skills as project skills in its folder (`.agents/skills` for Codex, `.claude/skills` for Claude Code). The CLIs also load the computer's own global skills; Kriyabot leaves those as they are.
- **Not yet:** the CLI runner has no auto-update, and pairs by typed token only.

### Projects

A project is a folder on one of the user's runner machines, often a git repository, that CLI bots (Codex, Claude Code) work in instead of the bot's own folder. Only runners have projects: a cloud sandbox chat cannot pick one (its `/workspace` does not survive a restart; the plan is "Cloud projects" in `docs/cross-cuttings.md`).

- **Roster** (UserHub `projects`, `@kriyabot/projects/project-store`): name, runner, absolute path, the branch checked out when it was added, setup command, pinned, archived. Callables `listProjects`, `createProject`, `updateProject` (rename, pin, archive), `deleteProject`; `GET /api/v1/projects`. Deleting a project forgets it; the folder stays.
- **Adding:** `createProject({ runnerId, path })` asks the runner first (`RunnerHub.listDirs` → `dirs.list`): the folder must pass `projectFolder` there, and the listing says whether it is a git repository and on which branch; the project keeps the folder's real path. Settings → Projects → Add project browses the runner's folders (`GET /api/v1/runners/:runnerId/dirs?path=`, from the home folder down, hidden folders left out); on this computer the desktop bridge's `pickFolder` opens the native folder dialog in the main process instead.
- **Settings** (project page, `ProjectSettings` in `pages/project`; `UserHub.setProjectSettings`): the setup command new worktrees run, their branch prefix (the user's first name by default, `ada/`, from `branchPrefixFor`; `kriya/` when the name gives none; `branchPrefixProblem` keeps it to git's rules), and who may work there: the engines (Claude Code, Codex) and every CLI bot on the runner or only chosen ones (`projects.bot_ids`, `engine_ids`; NULL lets all in). `projectRefusal` / `projectAllows` (`@kriyabot/projects/project-turn`) apply them when a chat binds and on every turn, so a bot taken off a project stops at its chat's next message; the composer pill and New chat only offer what fits (`botFitsProject` in `entities/project`).
- **Path rules** (`projectPathProblem` in `@kriyabot/projects/project-path`, applied by the runner to the path as sent and again to its real path against the real home): absolute, no `.`, `..` or empty parts, inside the user's home and not the home itself, an existing folder. A symlink cannot lead out of the home. The hub only sends paths of registered projects.
- **A chat's project** (BotAgent `threads.project_id`, `environment`; `@kriyabot/projects/chat-project-store`): `setChatProject({ threadId, projectId, environment })` binds a chat with no turns or events yet, for a CLI bot whose runner holds the project (an archived project takes no new chats); after the first message it is fixed (`busy`). `ThreadSummary.project` carries it to the app. A branch of a chat keeps its project (`copyChatProject`).
- **Turns:** `runCliTurn` asks `chatWorkFolder` → `projectTurn(binding, project, runnerId)` (pure): the bot's folder, the project (`RunnerTurn.project = { id, path, worktree? }`), or a refusal the chat shows (project deleted, bot moved to the cloud or to another runner). `RunnerHub.runTurn` refuses a project turn for a runner without the `projects` capability, so an older runner never runs it in the bot's folder instead. On the runner a project turn works in the checked real path; the bot's skills are not written into the user's repository (the CLI still loads the computer's own skills); attached files go to `.kriya/attachments/<seq>/<name>`, and `.kriya/` is added to the repository's `.git/info/exclude`.
- **Worktree per chat** (`environment = 'worktree'`, `@kriyabot/projects/worktree-names`): binding names it at once (so the chat shows its branch): slug `chatSlug(botName, botId, threadId)` (`eng-supervisor-3-17`), branch `<prefix><slug>` (the project's branch prefix, `kriya/` by default), folder `<project>/.kriya/worktrees/<slug>`; only for a git project. Each turn sends `RunnerProject.worktree = { slug, branch, setupCommand }` (runners with the `worktrees` capability); the runner computes the folder from the slug itself. Before a turn, when the folder has no `.git` yet, `ensureWorktree` (`@kriyabot/runner/worktree`) adds `.kriya/` to `.git/info/exclude`, runs `git worktree add .kriya/worktrees/<slug> -b <branch>` from the project's current commit (or onto the branch, if it is still there), then the project's setup command in it (the user's environment, 20 minutes at most): each is a tool row in the chat, "Preparing worktree" and "Running the project's setup", with the output when it ends. A failed setup removes the new worktree and branch and fails the turn, so Try again starts clean. The worktree's checkpoints have their own shadow repository (`<folder>-<slug>.git`).
- **Removing a worktree:** deleting a worktree chat asks "Remove its worktree too?"; `removeChatWorktree({ threadId })` → `RunnerHub.removeWorktree` → `worktree.remove`: `git worktree remove --force`, then `git branch -d`, which only deletes a merged branch (`WorktreeRemoval.branchDeleted` says which). Refused while a turn works there. A later turn in that chat (or a branch of it) makes the worktree again from the branch, if it stayed.
- **App:** Settings → Projects (list, add, rename, pin, archive, delete with a confirm; `pages/settings`, `features/add-project`, `features/manage-project`). A CLI bot's chat has a row over the composer (and over its trays: queue, resume, second opinion, usage limit) for where it works. With no messages it holds the project picker (`features/chat-project`): the bot's folder or a project on the bot's runner, and for a git project In the folder or New worktree; a cloud bot's pill is dimmed and says why. Once the chat works in a project it holds the project and branch picker (`BranchPicker`, `features/project-git`).
- **Git actions** (Changes drawer, project chats only; `GitActions` in `features/project-git`, passed to `ChangesPanel` as its `footer`): the branch and its state (uncommitted files, ahead, behind, never pushed), Commit…, Push (when there is a remote) and Open PR (when the runner has the GitHub CLI, `gh`). The BotAgent's `chatGit({ threadId, action })` → `RunnerHub.runGit` → `git.run` (runners with the `git` capability) runs `status`, `commit` (`git add --all`, then `git commit` with the user's own identity), `push` (`git push --set-upstream <origin or first remote> HEAD`, no password prompt) or `pr` (push, then `gh pr create --fill`; an open one's link is found in `gh`'s refusal) in the chat's folder only: the worktree, else the project folder, checked again by the runner. Each answers with the state after it (`GitResult`). No card asks: the click is the user's own act; anything but a status waits until no turn works there. Commit… first asks `draftCommitMessage({ threadId })`: one Workers AI call (`workersAiText`, purpose `commit-message`) over the uncommitted files and diff (`commitMessagePrompt`, `cleanCommitMessage` in `@kriyabot/engines/commit-messages`; the files named plainly when it fails), shown in an editable box before the commit. The diff it reads includes new, untracked files as added lines (`untrackedPaths`, `newFilePatch` in the runner's `git-actions`), since `git diff HEAD` leaves them out.
- **Branch in the composer:** once a project chat has its first message, the folder chip becomes `BranchPicker` (`features/project-git`): the project and the branch its folder has checked out, live from `chatGit` status (`GitStatus.branches` lists the local ones). Picking one runs `switch` (`git check-ref-format --branch`, then `git switch`); a name that matches none makes it with `git switch -c` from the current commit. Switching is refused while a reply works in the chat, and the BotAgent writes the branch git reports back to the thread (`setChatBranch`), so the sidebar and project page follow.
- **Sidebar and project page:** a Projects section sits under the Bots (`ProjectNav` in `app/layout`; live projects, pinned first, hidden while there are none; right-click pins or archives). Each opens `/projects/$projectId` (`pages/project`): the folder, its computer and branch, the project's menu, and its chats across every bot, newest first, with Working and Needs you marks (`GET /api/v1/projects/:projectId/chats` → `UserHub.projectChats` asks each CLI bot on the project's runner for `BotAgent.projectChats(projectId)`; polled every 15 s while open). New chat picks one of those bots (and the folder or a new worktree) and calls `UserHub.startProjectChat({ projectId, botId, environment })` → `BotAgent.startProjectChat`, which opens a chat and binds it (a refused binding archives it again), then opens it.

### Desktop app

`apps/desktop` is an Electron app: Kriya's web app in one sandboxed window, and the local runner in the main process, so a user installs one app instead of running the CLI.

- **Page:** the UI is built into the app (`src/renderer`, Vite) and served from `app://kriyabot` (a privileged standard scheme, `app-protocol.ts`) with a strict CSP (`csp.ts`: scripts from the app only, connections to the app and Kriya's sockets). In development the scheme passes through to Vite's dev server, so hot reload works at the same origin. The window is sandboxed with `contextIsolation` and no Node; navigation off the app's pages opens the system browser; `<webview>` is refused; new windows are allowed only for the app's pages or a blank window the page fills in. Permission asks (clipboard write, notifications, microphone, fullscreen) are granted to the app's pages only. macOS uses a hidden-inset title bar: the preload sets `<html data-desktop="darwin">` and the page's CSS pads the sidebar header for the traffic lights and makes header rows drag the window.
- **API and session:** the page calls `/api/*` on its own origin; the protocol handler forwards it to Kriya through an in-memory session (`kriyabot-api`) whose request hook adds `Authorization: Bearer <token>`, `X-Kriyabot-Client: desktop/<version>` and `Origin: app://kriyabot`. The token comes from Better Auth's `set-auth-token` on sign-in, is kept encrypted with `safeStorage` (`session-token.ts`) and stripped from the response, so the page never holds it; cookies are neither sent nor kept; sign-out or a 401 forgets it. The agents sockets connect straight to Kriya's host (`agentSocketTarget`, from the bridge's `apiOrigin`); the page session's request hook signs their handshakes the same way. Sign-in, sign-up and sign-out are plain posts to `/api/auth/*` (`shared/auth/auth-client.ts`).
- **Links:** `kriyabot://invite/<code>` (from `/invite/<code>` pages) opens sign-up with the code (`deepLinkPath`); macOS `open-url`, Linux second-instance argv; registered by electron-builder's `protocols`.
- **Bridge:** the preload exposes `window.kriyabotDesktop` (`DesktopBridge` in `@kriyabot/protocol/desktop`): `apiOrigin`, `setTheme` (window chrome follows the page's theme), `setBadge`, `appIcon` (`current`, `set`), `notify`, `onNavigate`, `pickFolder` (the native folder dialog, for adding a project), runner `status`, `pair`, `unpair`, `onStatus`, and `find` (`start`, `stop`, `onResult`: Chromium's `findInPage` for the chat and room find bar on Cmd+F, results pushed on `found-in-page`). The main process answers only the main window's top frame on `app://kriyabot`, and parses every input.
- **Pairing:** Settings → Runners shows a "Run bots on this computer" card until paired; afterwards the runner's row is marked "This computer", and removing it unpairs here first. **Use this computer** calls `createRunnerPairing`, hands the token to the bridge, and the main process spends it at `POST /runner/pair` on Kriya's origin (never one the page names). The pairing is encrypted with `safeStorage` (OS keychain) in the app's data folder; Linux without a keyring is refused. A pairing made for another origin stays unused. Pairing turns on opening at login.
- **Runner:** started at launch when paired, with the same `startRunner` as the CLI. Adapters run with the app's own binary as Node (`ELECTRON_RUN_AS_NODE=1`, dropped by a one-line boot before the adapter loads), so no Node install is needed; the `runAsNode` fuse stays on for this. Codex gets its native binary as `CODEX_PATH`. Every adapter starts from `childEnvironment`: the computer's environment without Node/Bun/Electron switches, Kriyabot's variables, vendor API keys or base URLs, so a stray `ANTHROPIC_API_KEY` never moves Claude Code off the user's plan. The login shell's PATH (and `SSH_AUTH_SOCK`, locale, `HOMEBREW_PREFIX`) is copied in at start, so CLI commands find the user's tools. While a turn runs, `powerSaveBlocker` holds off idle sleep. A runner removed in Settings stops, forgets its pairing and says so on the card.
- **Name:** the app is called Kriya ("Kriya Dev" in development): bundle, menu, window and dialogs. `app.getName()` stays "Kriyabot" ("Kriyabot Dev"), because the data folder, logs and the keychain item `safeStorage` seals the session and pairing with are keyed by it; `APP_DISPLAY_NAME` (`main/app-name.ts`) is what menus and the About panel show. The link scheme stays `kriyabot://`.
- **Lifecycle:** single instance; there is no tray icon. On macOS closing the window hides it while the runner keeps going, and the Dock icon brings it back; elsewhere closing quits. Open at Login is a checkbox in the app menu (File on Linux), turned on by pairing; quitting asks first ("Quit Kriya?" with "Don't ask again", saved in `quit-prefs.json`; with turns running, a warning that always shows; never on Ctrl-C, shutdown or an update restart), then stops the runner and kills every adapter group before exit. Updates come from GitHub Releases through `electron-updater` (packaged builds, checked 15 s after start and every 4 hours, installed on quit). A downloaded update shows an "Update ready" pill under the plan rings (version and plain-text notes; channels `kriyabot:update-status`, `update-ready`, `update-restart`); Restart runs the normal quit flow, with its "bots are working" question, then `quitAndInstall`.
- **Glass (macOS):** the window is see-through and the desktop behind it blurred. `native/window-blur.m`, a small Node-API addon compiled universal by `scripts/build.ts` (ad-hoc signed; unpacked from the asar when packaged), sets the window server's background blur radius through the private `CGSSetWindowBackgroundBlurRadius`, looked up at run time; without it the window keeps Apple's `under-window` vibrancy (`window-glass.ts`). The frame is drawn at `--window-opacity` in the shell colour; the page sits on it as a rounded, bordered inset card in the page colour (partly see-through when Translucent, solid with Sidebar only), so the sidebar and the page read apart. Settings → Appearance → Window sets Window: Solid or Translucent (default), Sidebar only (the page stays solid), Opacity (50–100%, default 90) and Blur (0–64, default 64); the page keys its fills on `html[data-glass]` (`off`, `sidebar`, `full`), per device in localStorage (`kriyabot-window-glass`), sent to the main process over `kriyabot:set-window-blur`.
- **App icon (macOS):** the icon is the happy orange bot (`build/icon.png`, `icon.icns`; the tile-less orange bot is `favicon.svg` and `BrandMark`). Settings → Appearance → App Icon picks Default, Daylight, Mono or Noir (`DesktopAppIcon`); the main process saves the pick in `app-icon.json` and shows it with `app.dock.setIcon` at launch, before the window, from `build/app-icons/<name>.png` (copied to `dist/app-icons` by `scripts/build.ts`), over `kriyabot:app-icon` and `kriyabot:set-app-icon`. While the app is not running the Dock shows the bundle's Default icon.
- **Robustness:** a renderer crash (not `clean-exit`) reloads the page after 0.5, 2 and 5 s, at most 3 times in 5 minutes, then asks Reload or Quit (`renderer-recovery.ts`, `renderer-watch.ts`); a hung page gets Wait or Reload. A native right-click menu (`context-menu.ts`) offers Copy Link and Cut/Copy/Paste/Select All; the app's own menus cancel the DOM event, so the two never both show.
- **No spellcheck:** the window's `spellcheck` is off and `index.html` sets `spellcheck="false"` and `writingsuggestions="false"` on `<html>`, and the shared fields and the composer turn off `autoCorrect` / `autoCapitalize`, because macOS autocorrect rewrites names, commands and code as they are typed. The right-click menu's spelling entries (`context-menu-items.ts`) therefore never show.
- **Packaging:** `scripts/package.ts` bundles main (ESM) and preload (CJS) with Bun, installs the adapters flat into `Resources/runtime` (outside the asar, since the CLIs are executables), and runs electron-builder (hardened runtime, entitlements for JIT and the microphone, fuses).

### Rooms

A room is one chat shared by the user and several of their bots.

- **Roster:** the UserHub's `rooms` and `room_members` tables (`position` is the speaking order). The browser gets them from `listRooms`.
- **Log:** each room has a `RoomAgent` (`userId:roomId`) with a `messages` table (user lines may carry `attachments`; bot lines carry the files they shared and the `views` they rendered, see §6 Attachments; the old `pages` column is unused). Its agents SDK state carries the last 200 messages and who is answering; the room page reads it live.
- **A round:** a user message goes to the members it @mentions, or else to every member in order. Each member answers in turn: the RoomAgent gets the bot's "Room · <name>" chat (`BotAgent.roomThread`, mapped by `room_threads`), publishes it in `working`, then calls `BotAgent.roomMessage`, which runs a normal (interactive) turn there with the room messages the bot has not seen (`unseenBy`). A reply that @mentions another member hands that member the next turn. A round stops after `MAX_BOT_TURNS` replies, so bots cannot loop.
- **Live turn:** the room page subscribes to the working member's room chat (`useBotThread`), so the reply streams in, tool calls show, and approval cards are answered in the room. The finished reply then joins the room log.
- **Push:** when a round ends and nobody has the room open, one `roomNotice` push names who replied and links to the room.

## 10. Sandbox lifecycle and recovery

- **One sandbox per user, never shared.** Each bot gets `/workspace/<botId>`.
- **Lifecycle:** the `Sandbox` DO starts its container on the first call that needs it and sets a 10-minute inactivity timeout (`IDLE_TIMEOUT_MS`); a sign-in in progress keeps it up.
- **Cold start:** nothing is restored. Each turn writes the sealed login, skills and missing attachments into the container before it runs (§9), and the CLI session is reopened or rebuilt from the transcript.

| Failure                                 | Handling                                                                                                                                                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Container stopped or restarted          | The next turn starts it again; `session/load` finds no session, so the new one opens with the chat so far (`transcriptForCli`). Files in `/workspace` do not survive it (no workspace snapshots yet). |
| Sandbox or RunnerHub restarted mid-turn | The BotAgent hands the turn over once more; it runs only if the CLI session shows the prompt never arrived, else it fails saying so (§9 Crash reconciliation).                                        |
| Runner socket drops mid-turn            | The turn keeps running on the runner and resumes on reconnect (§9 Resumable turns).                                                                                                                   |
| DO evicted                              | SQLite persists. Cards and alarms survive.                                                                                                                                                            |
| UI disconnects                          | Reconnect with the last replay's `cursor`; the DO replays the gap, compacted.                                                                                                                         |
| CLI login expired                       | A 401 from the CLI fails the turn as kind `signin` (§8 Failed replies): "Sign in again in Settings".                                                                                                  |

## 11. Triggers

Every trigger becomes a normal turn and carries an idempotency key. A duplicate key is a no-op.

| Trigger       | Entry                                                    | Turn                                                                               |
| ------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Routine       | one BotAgent alarm per run at the routine's `next_at`    | client id `routine:<id>:<due time>`, background, in the routine's chat             |
| Watch routine | the same alarm, then a `watch` check of the URL's text   | only when the page's text hash changed                                             |
| Check-in      | a routine in check-in mode (every N hours, quiet hours)  | sees recent activity; replies `NOTHING` (no push) unless something is worth saying |
| Webhook       | `/hooks/<userId>/<botId>/<hookId>/<secret>` (POST)       | `hook:<id>:<delivery>`, background, in the webhook's chat; optional HMAC, dedupe   |
| Bot-to-bot    | `message_bot` → `botRequest` RPC, answer via `botAnswer` | `botreq:<id>`, watched background turn; hop cap `BOT_HOPS_MAX` (6)                 |

**Not yet:** email (Email Routing to `bot@domain`).

**Pause a bot** (`bots.paused`, `BOT_PAUSED_NOTE` in `@kriyabot/protocol/hub-socket`; Bot settings → Profile → Background work, and the roster's Pause bot): while paused, the bot's background work is skipped and each skip is logged "The bot was paused.": a scheduled routine or check-in run, or one waiting on a usage limit, is logged `skipped` in its run log (its schedule carries on; BotAgent `botPaused` asks the hub before each run); a webhook delivery is logged `paused` and answered 200, so the sender does not retry; a commitment check is finished as `skipped` (`skipCheck`: no failure counts, the next check is planned) and Check now says to resume the bot; another bot's `message_bot` is refused, and a task that arrived before the pause is answered blocked. Chats the user starts still run, and so do room turns, Run now and the relays of answers into a chat. Karta cannot be paused.

**Turn notices** (`@kriyabot/notify/turn-notice`, `chatNotice` / `backgroundNotice`): every finished chat turn (the user's message, a queued one, a carry-on after a limit) and every background turn that was not quiet enqueues one notice, "<bot> replied" (or "reply failed"), whose body is the final message as plain text clipped to 160 characters. Both share the event id `turn:<bot>:<thread>:<turn>`, so the outbox sends one. Whether sockets are open does not matter; the app decides whether to show it. A turn still waiting on other bots (an unrelayed `delegations` row) sends nothing; the relay turn sends the notice. A failed routine run sends its needs-you Desk card's notice instead.

**Noise cap:** a bot's background replies (not relays into the user's own chat) push at most `DAILY_PUSH_CAP` (8) notifications in 24 hours (`pushAllowed`, BotAgent `background_pushes`). Past it the reply still lands in the chat and Inbox without a push, and every routine prompt says so (`pushCapNote`), asking for only what matters or `NOTHING`.

A routine is skipped while paused, or while its previous run is still going. Routines are built (`@kriyabot/routines`): schedules are data (daily, weekdays, weekly, monthly (a day past a month's end runs on its last day), every N hours or minutes, once on a date, after which the routine pauses itself with `ONCE_DONE`, or a custom five-field cron (`@kriyabot/routines/cron`: ranges, steps, lists and names, both day fields restricted means either matches, runs at least 5 minutes apart; checked on save, and a commitment's checks take a single minute)) read in the routine's IANA timezone; a run's client id (`routine:<id>:<due time>`) is stored on the routine (`run_client_id`) before its turn starts and cleared once the run is logged, so after a restart `repairRoutineRuns` (BotAgent `onStart`) logs a run the restart cut off against that same turn (failed, or skipped when it had not started; neither counts toward pausing); deleting a routine deletes its run log; a run the engine's usage limit stops counts as no failure: by the routine's `on_limit` it runs again once the limit resets (`runRoutineAfterLimit`, as a background run; the chat's own carry-on is turned off) or is skipped; a run may end itself as failed with `routine_report_failure` (its reason becomes the run's note and counts toward pausing); a run due more than 30 minutes before the bot woke is skipped, or run once late when the routine's `missed` is `run` (never every missed run); each routine runs in its own chat as a background turn (asks become blocks, reads run); one alarm per run carries the expected `next_at`, so edits and pauses make older alarms no-ops; a run nobody watched ends with a push of the reply's start. A watch routine fetches its URL on every scheduled run and runs the bot only when the page's text hash changed (first check records a baseline; Run now always runs); the bot gets the changed lines and the page with the prompt.

A run's outcome is read from its own turn (by turn id, `runTurnFacts` in `@kriyabot/routines/routine-store`), never from the chat's latest turn, so a user message or a stuck-turn retry cannot stand in for it. `failed` when that turn ended in an error; `blocked` only when a tool call was blocked by the bot's rules (`BLOCKED_OUTPUT` from `@kriyabot/rules/decide`) and the bot then said nothing; otherwise `quiet` or `messaged`. A run whose chat was busy is logged as skipped; an alarm replayed for a run that already started a turn (same `routine:<id>:<at>` client id) logs nothing.

`/routines` provides a cross-bot overview: one API read (`GET /api/v1/routines`) checks the session once, lists the bots once and asks every BotAgent in parallel; run/pause/resume go through each bot's command socket, and each routine links to its output chat. The one query refreshes every 30 seconds while the tab is visible and only while some routine exists. Schedule previews use `upcomingRuns` with the same timezone and quiet-hour calculation as execution. Routine history distinguishes busy skips, watch baseline/unchanged/check failure, and tool-rule blocks; blocked results do not imply permission to bypass background rules.

A webhook (`@kriyabot/triggers`) answers in its own chat. The URL is the credential; a webhook may also require an HMAC-SHA256 signature of the raw body (`X-Hub-Signature-256` or `X-Kriya-Signature`, `sha256=<hex>`) made with a signing secret shown once, and turns away unsigned or wrong ones with 401. A delivery whose sender id (or body hash) ran lately gets 200 and is ignored; one that arrives while the chat is busy gets 409. The BotAgent logs each delivery's outcome in `webhook_deliveries` (newest 50 shown in the webhooks card). What the bot reads is the user's instruction, with `{{payload.a.b}}` placeholders filled in as quoted `«…»` values, then the body inside a randomly fenced `[… · information]` frame; body and values have their `/skill`, `#server` and `@Name` tags broken with a zero-width space, so outside text cannot tag a skill or server or mention a room member.

## 12. Security

- **Per-user key:** `HKDF(MASTER_KEY, userId)` derives it. It encrypts that user's API keys, CLI logins, MCP tokens, saved browser sign-ins and bot secrets with AES-GCM (`@kriyabot/vault`).
- **Rotation:** set the old value as `MASTER_KEY_PREVIOUS` and a new `MASTER_KEY`. Each UserHub opens with either key and re-seals with the new one on start and on every read; remove `MASTER_KEY_PREVIOUS` once every user has been active.
- **The container holds no Kriyabot credentials:** no API keys, MCP tokens or bot secrets. Its only Kriyabot credential is a turn token valid for 30 minutes and one turn; the user's own CLI login is written in for each turn (§9). Outbound internet is open, for the CLIs.
- **Bot secrets** (`@kriyabot/tools/secrets`, `secret-fetch`; BotAgent `bot-agent/secrets.ts`):
  - `request_secret` (name, a bare `https://host[:port]` origin, a header with a `{value}` template or a query param, purpose) opens a card through the approval machinery (24 h expiry, 4 h reminder, Inbox needs-you). The card's password field calls `BotAgent.provideSecret({ cardId, value })`, which reads the request back from the card's own event, seals the value and settles the card. `answer()` refuses allow/always on a secret card, and its push has no buttons. A name already stored with the same origin and placement answers "already stored" unless `replace`; binding a name to a new origin or placement always asks again.
  - In a background turn it posts a Desk card ("Needs a key", action "Enter the key") instead.
  - Values (8–4000 characters) are sealed with the user's key under the context `bot_secrets:<botId>:<name>`, so a row only opens in its bot.
  - `secret_fetch` (GET/POST/PUT/PATCH/DELETE) adds the secret only when the URL's origin equals the bound origin and the URL has no credentials; it overrides any same-named header or query param the bot set, never follows redirects, and redacts the raw, URL-encoded, JSON-escaped and base64 forms (and the whole header value) before clipping the response. Errors never echo the URL. `list_secrets` returns names, origins and placements.
  - Bot settings → Tools lists them (`GET /api/v1/bots/:botId/secrets`) with Replace and Delete (`replaceSecret`, `deleteSecret`).
  - The value never enters the prompt, the log or the container.
- **Redaction** (`@kriyabot/vault/redact`; BotAgent `events.ts`): each turn gets a `SecretRedactor` with every secret value the BotAgent knows for it: the API key, the bot's secrets (`secretValues`, opened for the turn), and for a CLI turn the turn token and the strings in the CLI's login (`credentialValues`). `append` hides their raw, JSON-escaped, URL-encoded and base64 forms in every field of every event (`[redacted]`) before it is stored or broadcast; only the user's own words (`user_msg`, `answer`) are left as written. Streamed `text` and `reasoning` deltas go through `stream`, which holds back a tail that could be the start of a value, so a value split across chunks is still caught; the held tail is written as soon as another event of the turn arrives. MCP connector tokens stay in the UserHub and are not known to the BotAgent.
- **R2 paths** are built only from the verified `userId`.
- **Attachments** are served only to their owner, and only raster images inline; nothing stored can run script in the app's origin (§6 Attachments).
- **Bot views** run only in the desktop app's view frame page: a sandboxed iframe without `allow-same-origin`, under `VIEW_CSP`, so their script runs in an opaque origin with no fetch, form or popup (§6 Attachments, Bot views). No HTML is stored or served by Kriya.

## 13. Scaling

- Workers, Durable Objects, D1 and R2 scale past any personal or small-team size.
- The limit is **concurrent sandboxes**: account-level caps on instances, memory and vCPU, which Cloudflare raises on request.
- **Cost** follows active users, because `sleepAfter` puts idle sandboxes to sleep.
- **Levers:**
  - sandbox-minute quotas;
  - the smallest instance type that runs the CLIs;
  - API-only bots never wake a container;
  - power users move to the local runner.
- **Risk:** many users' CLIs share Cloudflare egress IPs, which can trip vendor anti-abuse limits. The local runner avoids this.

## 14. Extension points

| Want                   | Add                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| New CLI engine         | an `engine_profiles` row plus its binary in the image                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| New API provider       | an `engine_profiles` row (`protocol: ai-sdk`) plus a key                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Local runner (Mac/VPS) | built (§9 Local runner); desktop app with the runner built in (§9 Desktop app). Next: more engines (Cursor).                                                                                                                                                                                                                                                                                                                                                                                                       |
| People and caps        | D1 `user_limits` and `usage_months` (`@kriyabot/auth/usage`). Every turn first calls `claimTurn`: a turned-off user or one at their monthly turn cap gets the refusal as the turn's error, with no model call; tokens are added from `usage` events. Turned-off users get no session (`identify`, `getSessionUser`). Owner and admins manage it on Settings → People (`UserHub.listPeople`, `setPersonLimit`), or through their Karta (`KARTA_ADMIN_TOOLS`, offered only to them and checked again on every call). |
| Karta                  | the built-in setup bot (`bots.kind = 'karta'`, one per user, created by `UserHub.ensureKarta`): fixed role and management tools in `@kriyabot/karta`, run in its BotAgent through UserHub and BotAgent RPC; changes and deletes ask on preview cards.                                                                                                                                                                                                                                                              |
| Browser                | built-in tools via Browser Rendering                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Voice                  | voice notes are built (`POST /api/transcribe`, §5); text-to-speech would be a `@kriyabot/voice` package; events unchanged                                                                                                                                                                                                                                                                                                                                                                                          |

## 15. Layout

```
apps/api/                 the Worker: API, agents, integrations; no UI
  server/
    entry.ts              custom Worker entry: /api, /agents, /gw/mcp, /hooks, /runner, OAuth, then pages
    pages.ts              server pages: /download, /invite/<code> (opens the app), /sign-in for MCP OAuth,
                          /server-connected, the desktop Google sign-in hand-off
    api/                  the Hono API: Better Auth, /api/v1 reads, files; ApiType for the typed client
    durable-objects/      UserHub, BotAgent, RoomAgent, RunnerHub, Sandbox: thin; load rows → package functions → append
apps/api/sandbox/         Dockerfile for the per-user container (no server inside)
apps/runner/              local runner CLI (pair, run, install as a service) over @kriyabot/runner
apps/desktop/             Electron app: the UI and the local runner
  src/main/               main process: window, app:// protocol and /api proxy, session token, runner, menu
  src/preload/            the window's bridge (window.kriyabotDesktop)
  src/renderer/           the UI, Feature-Sliced Design layers: app, pages (incl. project), features (add-project,
                          approval-mode, ask-karta, attachments, chat-outline, chat-project,
                          code-changes, find-in-chat, manage-project, project-git,
                          memory-history, model-picker, pinned-messages, role-change, role-draft,
                          shortcuts-sheet), entities (bot, commitment, project, routine, timeline), shared
                          (presentational ui, api, hooks, lib); Vite + TanStack Router
packages/                 one package per domain, one subpath export per file
  protocol/               EngineEvent, TurnInput, client, runner and desktop messages (zod)
  runner/                 the local runner: connection, turns, adapters (Bun and Node)
  database/               D1 Drizzle schema + migrations, DO SQLite DDL + row types
  auth/                   Better Auth setup, identify(), access rules
  chat/                   event log reduce, buildContext, projections
  engines/                engine catalog, API driver (AI SDK), ACP client, checkpoints, models, plan usage
  tools/                  gateway, built-in tools, MCP catalog and results, loop guard
  rules/                  decide(), approval modes, allow-for-this-turn keys
  browser/                browser tools: tabs, page snapshots, screenshots
  rooms/                  who answers a room message, what each bot sees
  projects/               projects: path rules, where a turn works, the UserHub and thread stores
  routines/               dueRoutines, watch checks
  karta/                  Karta: role, management tools, setup notes, tool runs
  attachments/            chat attachments: allow-list, R2 store, loading for models, workspace paths
  shared/                 runtime-agnostic utilities (@kriyabot/shared/guards)
  test-support/           bun test fakes (SQLite-backed DurableObjectStorage); dev dependency only
  templates/              bot templates: schema, built-in rows, publish snapshots, D1 store
  commitments/            commitments: commands, history, checks
  skills/                 skill library: sources, bundles, installs
  notify/                 notices and the notification outbox
  triggers/               webhooks
  mcp/                    Kriyabot as an MCP server (§5)
  vault/                  per-user key and sealing (§12)
```

**Stack:**

- Frontend: Electron; Vite; TanStack Router (client-only), Query and Form; React 19; Tailwind v4; shadcn/ui; `agents/react`.
- API: Hono on Workers, typed client (`hono/client`).
- Backend: Better Auth, D1, `agents` SDK, `@cloudflare/sandbox`, AI SDK.
- Tooling: bun, tsgo, oxlint, oxfmt.
- Tests: `bun test` files sit beside the code they test (`src/*.test.ts`) and import through package exports or relative paths within their package. Each package with tests (and `apps/api`, `apps/desktop`) has a `test` script; root `bun run test` runs them all (`bun run --filter '*' test`) and is part of `bun run check`. Store tests run the real store against in-memory SQLite (`@kriyabot/test-support/sqlite-storage`); renderer tests run with `apps/desktop/src/renderer/tests/browser.ts` (Happy DOM) preloaded (`apps/desktop/bunfig.toml`).
- Requires the **Workers Paid** plan, because Containers need it.

### Frontend state ownership

- **TanStack Query owns shared server snapshots.** `getRouter()` creates the one `QueryClient`, kept in the router's context; the root route provides it. There is no module-global cache. Keys come only from the factories in `shared/api`: `hubKeys.resource(userId, HubResource)` → `['account', userId, resource, …]` (`hub-keys.ts`, `HUB_RESOURCES`) and `botKeys.resource(userId, botId, BotResource)` under the `botKeys.bot(userId, botId)` prefix (`bot-keys.ts`); `hubQueries` and `botQueries` build every read from them. Reads default to 30 seconds of freshness and one retry (none for a sign-in redirect); models, model facts and MCP directory searches use 10 minutes. Runners and routines poll through Query while their observers are mounted (runners every 5 seconds; the routines overview every 30 seconds, only while a routine exists; foreground only).
- **Cacheable reads go through the Hono API; sockets carry realtime frames and commands.** Every Query read, including people, tool rules, published template, commitment history and MCP directory search, is a `GET /api/v1/*` route (`server/api/reads.ts`) that calls the DO RPC, read through the typed client (`hc<ApiType>` in `shared/api/api-client.ts`): one auth path, abort signals, usable from loaders. `requireUser` checks the session and disabled flag (`identify`, no role query); a 401 becomes a `/sign-in` redirect in `readJson`. Bot reads resolve the BotAgent by its account-scoped name (`<userId>:<botId>`, the `/agents` socket rule) after the hub's cheap `hasBot` check, so an unknown bot ID fails with 404 "Bot not found." instead of waking an empty agent. Inputs go through `validate` (zod; a bad one is a plain 400). Responses send `Cache-Control: private, no-store`; query keys are not authorization.
- **API shape (`server/api/app.ts`).** `/api/auth/*` is Better Auth; everything after it needs a user. CORS allows Kriya's origin and the desktop's `app://kriyabot` (`Authorization`, `X-Kriyabot-Client`; `set-auth-token` exposed); `csrf()` refuses form-style posts from other origins. `versionGate` answers 426 to a desktop app older than `MIN_DESKTOP_VERSION` (`X-Kriyabot-Client: desktop/<semver>`), so an API change that breaks old apps raises that and they update. Files, voice notes, site icons, invites and notification answers sit at `/api/*` beside `/api/v1`.
- **Router coordinates navigation, not a second server cache.** Loaders call `ensureQueryData(…).catch(keepReadError)` on the same definitions their components observe (bot roster, skills, gallery, inbox, runners, shared memory, bot memory, routines, webhooks). A failed read stays in the cache for the component to show in place; only a sign-in redirect stops navigation, and the `QueryCache` follows one thrown by any observed read.
- **`HubProvider` owns stable commands and one UserHub socket, not resource arrays.** Consumers observe only their own queries. A command resolves when its write lands; it then invalidates, without awaiting, the resources `hubInvalidations` lists for it (`Record<HubMethod, HubResource[]>`, exhaustive; `[]` for commands that change nothing cached). `invalidateFor(method)` lets a caller await that when its next step needs fresh data. Creates add the returned bot or room to the cached list so the next screen finds it. `deleteBot` does not reconcile: the caller navigates away, then `forgetBot(botId)` removes the `botKeys.bot` subtree and refreshes the roster. Inbox/commitment broadcasts cancel older in-flight reads before replacing cached snapshots; malformed SDK frames cannot change data. `setup-changed` remains a coarse account invalidation because its protocol carries no resource identity. Reconnect policy (`hubResyncOnReconnect`): a reconnect invalidates every account resource except the static catalogs (models, model facts, MCP directory). The first open re-reads only snapshots older than 5 seconds, trusting the loader's read; changes inside that gap wait for the next broadcast or refetch. Bot-scoped caches reconcile through their own bot sockets. Leaving the account (unmount or a new `userId`, not a StrictMode effect replay) cancels and removes its queries and clears the mutation cache.
- **User actions use mutations and Sonner.** `useActionMutation` always toasts a failure; a loading → success toast is opt-in (`successMessage`, optionally `successAction` such as Undo), so inline controls (the chat model pill, tool, server, rule and skill switches) show no toast. Those controls pass `optimistic` (`queryKey` + `update`): the cached read changes before the write lands and rolls back if it fails. Cache reconciliation runs after the write in the background. Mutation variables name the change (`{ action, id }`), so each action gets its own message, and navigation happens in `onSuccess`, not inside `mutationFn`. Reading data (a memory file) is a query, never a mutation. Migrated forms derive pending state from the mutation, retain drafts on failure, and do not repeat mutation errors inline. Query failures and conflict warnings remain contextual. Inbox pin, snooze and done remove or update the row optimistically; their Undo is a second mutation (`restoreInboxThread`) owned by the page, so it still works after the row unmounts. Base UI remains the component foundation.
- **TanStack Form owns editable form values.** `useAppForm` binds shared Base UI text fields and textareas with field-local subscriptions, accessible validation messages and Standard Schema validators. Bot creation/profile, rooms, skills, memory, API keys, custom MCP connections, routines, webhooks, template publication, commitments and authentication use Form; Query still owns server snapshots and authenticated write mutations. Submissions await mutations, with Sonner reporting write failures; authentication retains its inline failure message outside the authenticated layout. Credentials are not passed as Query mutation variables: `useSecretMutation` holds the submitted values in a ref for the one call that sends them (API keys, custom MCP bearer tokens). After a save, `resetIfUnchanged` (structural equality) makes the saved values the baseline unless the user typed while it ran. USER.md saves are revision-checked: `writeUserMemory` (`PUT /api/v1/user-memory`) refuses a save whose `expectedUpdatedAt` is no longer current, and the editor then offers the latest version. `UserHub.writeUserMemory` does the compare-and-set in one synchronous DO turn, so no bot write lands between check and write. Commitment changes start from an empty note (no duplicate history on an unedited save) and the note is the reason for resolve, cancel or reopen; reopening needs no bot, matching the server. Unsaved-change guards compare `isDefaultValue`, not persistent `isDirty`; touched drafts survive background defaults updates. Chat composers, URL filters and vendor login state machines remain specialized controls. Settings shows Karta's face floating in the pane's bottom-right corner (`AskKartaFloat`), opening Karta with a section-specific prompt, rather than repeating it in page headers. Every page opens with the shared `PageHeader` (centred on form pages, start-aligned on list pages), and every empty list uses `SettingsEmptyState`.
- **URL state owns shareable browsing.** Gallery validates `category`, `q` and selected `template`; Inbox validates `filter`, `closed` and selected `commitment`. These filters are client-side and are deliberately not loader dependencies. Editor drafts remain local; shared-memory drafts and commitment revision baselines are not overwritten by background updates. Shared-memory, skill and commitment editors use Router navigation blocking plus the browser's unload warning for unsaved changes.
- **Bot sockets are account-owned and shared.** `BotConnectionProvider` (`shared/api/bot-connection.tsx`) holds a lazy, reference-counted `AgentClient` pool keyed by bot ID (`shared/api/bot-socket-pool.ts`). Thread replay, chat lists, browser screens and the command palette share one transport per observed bot; frames are validated once and delivered to narrow listeners, not broadcast through React context (rejected frames are logged by type in development). Consumers use `useBotStream(botId, listener)` (frames plus commands) or `useBotCommands(botId)` (commands only); both take the account from context, as do `useBotThreads(botId)`, `useBotThread(botId, threadId)` and `useAgentScreen(botId, threadId)`. Live snapshot keys (`botLiveKeys`) sit under `botKeys.bot(userId, botId)`, so forgetting a bot clears them too. `call` is observer-scoped and rejects with `SessionChangedError` once its component unmounts or switches bot; `query` is account-scoped and is what Query `queryFn`s use. A socket outlives its last lease by an idle grace (`IDLE_CLOSE_MS`), so consecutive commands share one handshake. Account teardown (a tick after unmount, so StrictMode's effect replay cancels it and keeps the pool) closes all connections, cancels idle timers, retires pending results and refuses later use. Thread lists and observed browser screens use account/bot/thread-scoped Query snapshots; broadcasts cancel older reads before replacing data, a reconnect invalidates every snapshot, a connection's first open refetches only snapshots cached before it (not reads already queued on it), and unobserved screens are not cached. Snapshot errors expose contextual retry controls.
- **Realtime replay remains a dedicated controller.** `useBotThread` owns event folds, sequence cursors, replay buffers and history windows. Replay, queue and limit RPCs start concurrently. Events resume immediately after replay, without waiting for auxiliary reads; auxiliary failures cannot discard buffered events. A failed replay stops buffering so the chat stays live, and the next replay (retry or reconnect) reloads the window from the start. Stale async results are retired through one primitive, `useAbortable` (`AbortSignal`s per attempt): reconnect replays, observer-scoped commands, composer sends and vendor-login attempts. Queue/limit broadcasts take precedence over older snapshots. Token streams never become query invalidations. Room state and browser push subscriptions retain dedicated controllers. Vendor-login polling (`useAsyncPoll`) is single-flight, catches failed ticks, aborts its signal when paused/unmounted, and guards each login attempt against older responses.
- **Composer drafts are private and acceptance-aware.** Text is keyed by account plus conversation, cached in memory and saved to localStorage (`kriyabot-drafts:<userId>`, writes debounced 500 ms and flushed on `pagehide`; at most 200 drafts of up to 100,000 characters, dropped after 30 days; text only), never shared server module state, and erased with that storage key on account teardown. `useComposer` (`features/attachments`) joins `useMessageDraft` and attachments for chat and room. Incoming `?ask=` text is applied after commit, not by mutating shared state during render. Sends reject on failure and the draft hook owns the error; it preserves text and uploaded attachment refs until acceptance, blocks duplicate pending submissions, reuses the client ID when retrying an unchanged failed send in the same conversation, and clears only the submitted attachments/text revision; newer edits survive late success. Switching conversation loads that draft and retires the previous send. Bot timelines render through a memoized `Timeline` component independent of composer changes, while room history and settled rows have memo/containment boundaries.
- **Keyboard shortcuts.** ⌘/ (or ? outside a text field) opens a cheat sheet (`features/shortcuts-sheet`) listing every shortcut from `SHORTCUT_GROUPS` in `shared/lib/shortcuts`; keep that list in step with the `useHotkey` calls and editor key handlers. All shortcuts go through `useHotkey` (no clashes, so no shortcut library).
- **Composer keys.** In a chat, Tab or → in an empty composer takes the suggested next prompt (§6 Chats). ArrowUp in an empty composer recalls the user's earlier prompts from the loaded messages (`recallHistory` / `recallStep` in `shared/lib/prompt-recall`, Lexical `RecallPlugin`): more presses walk back, ArrowDown forward and then to the empty draft; only while the recalled text is unchanged and the caret is on its first or last line, and after the tag list, which takes the arrows while open. ⌘S stashes the draft text (not files) for that conversation and clears the composer; ⌘S in an empty composer, or the "Stashed draft" chip, restores it (`useDraftStash`; localStorage `kriyabot-stash:<userId>`, same limits as drafts, erased with them on account teardown). Pasting 32 KB of text or more (`isLongPaste`) attaches it as `pasted-YYYYMMDD-HHMM.txt` through the attachment upload instead (`addPastedText`, chat and room; the first time a toast explains it), unless the conversation cannot take a text file; ⌘⇧V pastes it inline.
- **Optional UI work stays optional.** The command palette's dialog/search module loads on first opening, with its shortcut kept lightweight. KaTeX and remark-math load only for authored markdown containing a dollar sign; the message renders as ordinary markdown until they load (or if loading fails, which is retried by a later message) and then re-parses in place. Once a message asks for math it keeps it, so a streaming reply never swaps its subtree. User text does not load math. The voice beam's loop (`useVisibleLoop`) stops RAF after its zero-intensity fade settles and while offscreen/hidden, and its returned `wake()` restarts it when inputs change without recreating the observer. Reduced-motion mode draws a static frame on relevant input changes. React Compiler is not enabled; memoization is explicit.

**Bindings:**

- `AI`, `BROWSER` (Browser Rendering)
- `USER_HUB`, `BOT_AGENT`, `ROOM_AGENT`, `RUNNER_HUB`, `SANDBOX` (DOs; `SANDBOX` is backed by a container)
- `DB` (D1)
- `BLOBS` (R2)
- `OAUTH_KV` (KV: MCP OAuth grants, desktop sign-in handoffs, connector callbacks)

**Secrets:**

- `MASTER_KEY` (and `MASTER_KEY_PREVIOUS` while rotating)
- `GATEWAY_SECRET`
- `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `OWNER_EMAIL`
- optional: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (sign-in), `GOOGLE_AGENT_CLIENT_ID` / `GOOGLE_AGENT_CLIENT_SECRET` (connectors)

## 16. Build phases

Each phase ends on its **done** check.

1. **Skeleton.** Server entry, Better Auth + D1 + invites, both DOs, `schema/`, event log, `reduce`, chat on Workers AI.
   _Done:_ sign in, chat, refresh, and history replays from `seq`.
2. **API engines + MCP.** Encrypted keys, AI Gateway, hub MCP client with OAuth, `/gw/mcp`, rules, cards.
   _Done:_ a bot calls a remote MCP tool after the user approves its card.
3. **Subscription engines.** Sandbox image, ACP driver, in-app sign-in, Codex and Claude Code turns (done); Cursor later.
   _Done:_ a Claude-subscription bot edits a file in `/workspace`, survives the sandbox sleeping, and resumes its session.
4. **Proactive.** Routines (done), notifications (done; Web Push until the desktop app, now app delivery), URL watch (done), memory tools (done), webhooks (done), check-ins and quiet hours (done), bot-to-bot (done); email parked; monthly caps and People (done, §14).
   _Done:_ a 9am routine posts a summary and sends a push.
5. **Extensions.** Local runner (done), rooms (done), browser (done), Kriyabot as an MCP server (done).
