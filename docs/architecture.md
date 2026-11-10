# Kriyabot architecture

The target design. Status: **planned**. The repo holds only the scaffold. When code diverges from this file, update this file in the same change.

## 1. Shape

Kriyabot is a roster of AI bots you chat with. Each bot has its own role, memory, model, rules, routines and tools. One Cloudflare Worker serves the UI and the backend. Durable Objects hold all state. Subscription agents (Codex and Claude Code; Cursor later) run as unmodified vendor CLIs inside a per-user Cloudflare Sandbox.

```
Browser (TanStack Start UI)
   │  HTTPS + WebSocket
   ▼
Worker `kriyabot`  (one deploy: TanStack Start + custom server entry)
   ├─ Better Auth  ─► D1 `kriyabot-core`   users, sessions, invites, roles, quotas, usage
   ├─ UserHub DO   (id = userId)            config, keys, MCP client, engine accounts
   ├─ BotAgent DO  (id = userId:botId)      event log, projections, rules, routines, memory
   ├─ Sandbox      (id = userId)            container: runner + vendor CLIs + /workspace
   ├─ AI Gateway   ─► Workers AI · Anthropic · OpenAI · OpenRouter
   ├─ R2 `kriyabot-blobs`                   large payloads, attachments, encrypted snapshots
   └─ Email Routing · Web Push
```

**Ownership.** Each piece of state has exactly one owner:

| Owner          | Owns                                                                                                                                       | Holds none of                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| D1             | identity, invites, roles, quotas, daily usage                                                                                              | bot data                                     |
| UserHub        | bots roster, engine profiles and accounts, encrypted API keys, MCP connections and tokens, tool catalog, shared memory, push subscriptions | chat history                                 |
| BotAgent       | one bot's event log, projections, threads, rules, routines, memory, secrets                                                                | MCP tokens, API keys                         |
| Sandbox/runner | live CLI processes, files on disk, cached CLI logins                                                                                       | durable truth: the DO is the source of truth |
| R2             | blobs and encrypted snapshots, under `u/<userId>/…`                                                                                        | anything queried                             |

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
  - Drivers dispatch on `engine_profiles.protocol`: `acp`, `ai-sdk`, or `stream-json` (reserved).
- **Pure logic, effects at the edges.**
  - Each domain is a package (§15). Inside it, pure functions and effectful code (network, container, MCP, R2, push) live in separate files; a pure file imports nothing effectful.
  - DO classes stay thin: load rows, call the pure functions, append and persist.
- **Hot/cold split.**
  - Rows are small and fixed-shape.
  - Any payload over 12k characters (tool output, files, screenshots) goes to R2. The row keeps a `blob_ref`.
- **Keys.** Integer or ULID ids, with a per-bot `seq`. The only JSON column is the opaque `payload`.

**Pure functions** (home package in brackets):

```ts
reduce(p: Projections, e: EventRow): Projections                          // [chat]
buildContext(bot: BotRow, mem: MemoryRow[], tools: ToolRow[], recent: EventRow[]): TurnInput  // [chat]
decide(rules: RuleRow[], tool: ToolRow, ctx: TurnCtx): "allow" | "ask" | "block"  // [rules]
shapeResults(events: EventRow[]): EventRow[]      // [tools] 12k cap, newest 3 pages, newest 2 images
loopGuard(recent: EventRow[]): { blocked: boolean; reason?: string }   // [tools] 5 identical calls
dueRoutines(rows: RoutineRow[], now: number): RoutineRow[]              // [routines]
toAcpArgs(profile: EngineProfileRow, input: TurnInput): { cmd: string; args: string[]; env: Env }  // [engines]
parseAgentPath(pathname: string): AgentTarget | null                    // [auth]
ownsInstance(userId: string, target: AgentTarget): boolean              // [auth]
```

## 3. Schema

The source of truth is `@kriyabot/database` (`packages/database/README.md`). The blocks below are the target shape; columns land phase by phase through append-only migrations.

### D1 `kriyabot-core`

```sql
-- Better Auth tables: user, session, account, verification
CREATE TABLE invites (code TEXT PRIMARY KEY, email TEXT, created_by TEXT, used_at INT);
CREATE TABLE user_roles (user_id TEXT PRIMARY KEY, role TEXT CHECK(role IN ('owner','admin','member')));
CREATE TABLE quotas (user_id TEXT PRIMARY KEY, turns_day INT, sandbox_min_day INT, bots_max INT, disabled INT DEFAULT 0);
CREATE TABLE usage_day (user_id TEXT, day TEXT, turns INT, sandbox_sec INT, ai_neurons INT, PRIMARY KEY(user_id, day));
-- templates users published for everyone on this instance (built-ins live in code)
CREATE TABLE bot_templates (id TEXT PRIMARY KEY, creator_user_id TEXT, creator_name TEXT, source_bot_id INT,
  name TEXT, category TEXT, template TEXT, created_at INT, updated_at INT, UNIQUE(creator_user_id, source_bot_id));
```

### UserHub

```sql
CREATE TABLE bots (id INTEGER PRIMARY KEY, name TEXT, role TEXT, avatar TEXT, engine_id TEXT, model TEXT,
  fallback_engine_id TEXT, level TEXT CHECK(level IN ('ask','edits','auto','full')), created_at INT,
  starter_prompts TEXT);  -- JSON string[], up to 3 example first messages (set by templates)
CREATE TABLE engine_profiles (id TEXT PRIMARY KEY, kind TEXT CHECK(kind IN ('api','cli')),
  protocol TEXT, cmd TEXT, args TEXT, env_strip TEXT, login_cmd TEXT, models_cmd TEXT, version TEXT);
CREATE TABLE engine_accounts (engine_id TEXT PRIMARY KEY, status TEXT, auth_blob_ref TEXT, checked_at INT);
CREATE TABLE api_keys (provider TEXT PRIMARY KEY, ciphertext BLOB, iv BLOB, added_at INT);
CREATE TABLE mcp_servers (id INTEGER PRIMARY KEY, name TEXT, url TEXT, status TEXT, auth TEXT);
CREATE TABLE tools (id INTEGER PRIMARY KEY, source TEXT CHECK(source IN ('builtin','mcp')), server_id INT,
  name TEXT, schema_ref TEXT, effect TEXT CHECK(effect IN ('read','write','destructive')),
  action_class TEXT, UNIQUE(server_id, name));
CREATE TABLE bot_tools (bot_id INT, tool_id INT, PRIMARY KEY(bot_id, tool_id));
CREATE TABLE shared_memory (key TEXT PRIMARY KEY, body TEXT, rev INT);
CREATE TABLE push_subs (id INTEGER PRIMARY KEY, endpoint TEXT UNIQUE, keys TEXT);
```

### BotAgent

```sql
CREATE TABLE threads (id INTEGER PRIMARY KEY, title TEXT, engine_id TEXT, resume_cursor TEXT,
  last_seq INT, archived INT DEFAULT 0);
-- one row per turn; a row with ended_at NULL means the thread is busy
CREATE TABLE turns (id INTEGER PRIMARY KEY, thread_id INT, started_at INT, ended_at INT,
  outcome TEXT CHECK(outcome IN ('done','error','interrupted')));
CREATE TABLE events (seq INTEGER PRIMARY KEY, thread_id INT, turn_id INT, at INT, type TEXT,
  client_id TEXT, ref TEXT, payload TEXT, blob_ref TEXT);
CREATE INDEX ev_thread ON events(thread_id, seq);
CREATE INDEX ev_thread_turn ON events(thread_id, turn_id);  -- chat windows and history pages by turn
CREATE UNIQUE INDEX ev_client_id ON events(client_id) WHERE client_id IS NOT NULL;  -- send idempotency

-- projections (rebuildable from events)
CREATE TABLE messages (id INTEGER PRIMARY KEY, thread_id INT, turn_id INT, role TEXT, text TEXT,
  status TEXT CHECK(status IN ('streaming','done','error')), first_seq INT, last_seq INT);
CREATE TABLE cards (id TEXT PRIMARY KEY, thread_id INT, kind TEXT, action_class TEXT, detail TEXT,
  state TEXT, opened_seq INT, closed_seq INT, expires_at INT);
CREATE TABLE usage_daily (day TEXT, engine_id TEXT, tokens_in INT, tokens_out INT, cost_micros INT,
  PRIMARY KEY(day, engine_id));

-- config as data
CREATE TABLE rules (action_class TEXT PRIMARY KEY, mode TEXT CHECK(mode IN ('allow','ask','block')));
CREATE TABLE routines (id INTEGER PRIMARY KEY, cron TEXT, prompt TEXT, watch TEXT, paused INT, next_at INT);
CREATE TABLE routine_runs (id INTEGER PRIMARY KEY, routine_id INT, turn_id INT, started_at INT, outcome TEXT);
CREATE TABLE memory (path TEXT PRIMARY KEY, body TEXT, rev INT);       -- MEMORY.md, log/YYYY-MM-DD.md
CREATE TABLE secrets (name TEXT PRIMARY KEY, origin TEXT, ciphertext BLOB, iv BLOB);
```

`events.type` is one of `user_msg`, `text`, `reasoning`, `tool_start`, `tool_end`, `approval`, `answer`, `question`, `usage`, `done`, `error` or `trigger`.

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
  | { type: "tool_start"; callId: string; name: string; input: unknown }
  | { type: "tool_end"; callId: string; output: unknown; ok: boolean }
  | { type: "approval"; cardId: string; action: string; detail: string }
  | { type: "question"; cardId: string; text: string; options?: string[] }
  | {
      type: "usage"
      inputTokens: number
      outputTokens: number
      costMicros?: number
      contextTokens?: number
    }
  | { type: "done"; resumeCursor?: string }
  | { type: "error"; message: string }
```

### API engines

- They run inside the BotAgent through AI SDK `streamText`, with the model from `createAI` (`agents/models/ai-sdk`). Every call goes through AI Gateway.
- **Providers** (engine rows in `@kriyabot/engines/catalog`):
  - Workers AI, the zero-setup default.
  - Bring-your-own keys: Anthropic, OpenAI, Google AI, OpenRouter. The vendor's `@ai-sdk/*` model is built with the user's key and sent with `vendorKey: "request"`, so the user's provider account pays.
- **Keys:** sealed in the UserHub (§12). The BotAgent asks `UserHub.getApiKey` over DO RPC per turn; the key never enters the log.
- **Models:** pickers list models live from each provider (`UserHub.listModels`, cached 10 minutes). `defaultModel` is only the first choice when an engine is picked.
- **Model facts (models.dev):** `UserHub.listModels` attaches `facts` (`ModelFacts` in `@kriyabot/protocol/hub-socket`) to each model it knows, and `UserHub.modelFacts({ engineId, model })` answers for one model (the chat page's attach button and context ring).
  - Source: `https://models.dev/api.json`, fetched by `loadModelsDev` (`@kriyabot/engines/models-dev`), trimmed to the five mapped providers and the fields we read (about 160 KB of 6 MB), and kept 24 hours in isolate memory plus the Cache API (`models-dev` cache, one entry per data centre, shared by all users). Cache API over KV: no binding, no writes billed, and a miss costs one public fetch. A failed fetch is retried after 10 minutes; until then there are no facts and everything behaves as before.
  - Mapping (`FACT_SOURCES`): each engine reads its own provider entry, so price and window come from where the model runs (gpt-oss-120b is $0.35/$0.75 per M on Workers AI, $0.016/$0.059 on OpenRouter). Codex and Claude Code read `openai` / `anthropic` for capabilities only and always price as `{ kind: "plan" }`; a direct-API price never shows for a subscription engine, and a plan never for an API one.
  - Uses: picker rows show glyphs (images, tools, reasoning), the context window and the price ("$3 · $15 /M", "In plan"); `attachmentSupport` / `attachmentCaps` take image and raw-PDF support from the input modalities, falling back to the old rules (Workers AI vision regex); the context ring uses `facts.context` when the engine reports no window.
- **Gateway:** metadata tags every call with `userId`, `botId` and `turnId`.
- **Tool loop:** the harness runs it, with `maxSteps` 40.
- **Light computer:** an optional tool for these bots, built on Dynamic Workers. It gives JS scripts and a virtual filesystem stored in the DO, so a bot can work without waking a container.

### CLI engines

Each CLI engine is the unmodified vendor CLI, driven over ACP by the runner (§9):

| Profile              | Process                                     | Login, run inside the sandbox; the UI shows only the link or code |
| -------------------- | ------------------------------------------- | ----------------------------------------------------------------- |
| `codex-sub`          | `codex-acp`                                 | `codex login --device-auth`                                       |
| `cursor-sub`         | `cursor-agent acp`                          | `cursor-agent login`, or a `CURSOR_API_KEY`                       |
| `gemini-sub`, custom | `gemini --experimental-acp`, any ACP binary | that CLI's own login                                              |

**Subscription rules:**

- Kriyabot contains **no OAuth client code** for ChatGPT. The CLI owns its credentials; Kriyabot only stores the CLI's own login file, sealed.
- `env_strip` removes `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` so a subscription session stays on the subscription.
- Engine accounts belong to one user and are never shared or transferred.
- **ChatGPT-plan login runs only through the local runner (§14).** Hosted use needs OpenAI's approval. Hosted Codex uses an API key.
- If an ACP adapter falls behind its CLI, add a native driver (Claude `stream-json`, `codex app-server`) behind the same interface.

## 5. Request entry and auth

1. Every request is checked in the TanStack Start server entry or middleware. `identify(req) → userId` comes from the Better Auth session cookie, which WebSocket upgrades carry too, because they are same-origin.
2. `/agents/user-hub/<id>` requires `id == userId`. `/agents/bot-agent/<id>` requires the id to start with `userId:`.
3. Some paths carry their own credential instead:

   | Path                 | Credential                                 |
   | -------------------- | ------------------------------------------ |
   | `/gw/mcp`            | turn token                                 |
   | `/hooks/:bot/:token` | per-hook secret, compared in constant time |
   | `/oauth/callback`    | MCP OAuth state                            |
   | `/api/auth/*`        | Better Auth itself                         |
   | `/runner/*`          | the runner's own `userId.runnerId.secret`  |

4. Sign-up is email + password and invite-only (`decideSignUp` in `@kriyabot/auth/sign-up-policy`):
   - The first account on `OWNER_EMAIL` needs no invite and becomes `owner`.
   - Everyone else sends `inviteCode` in the `/api/auth/sign-up/email` body. Better Auth's `user.create.before` hook claims the invite atomically, so a code is spent once; an invite locked to an email accepts only that email.
   - New accounts get a `user_roles` row: `owner` or `member`.
   - Owners and admins mint codes with `POST /api/invites` (`{ email? }` → `{ code }`).
   - `GET /api/site-favicon?domain=<host>` (signed in) returns a site's raster favicon for chat link chips. The Worker fetches it (Google, then DuckDuckGo) so the browser never asks a third party, and keeps it a week in the Cache API.
   - `POST /api/transcribe` (signed in) turns a composer voice note (16 kHz mono WAV, under 5 minutes) into `{ text }` with Whisper (`@cf/openai/whisper-large-v3-turbo`) on Workers AI. The audio is not stored; usage runs on the Workers AI free daily allowance.
5. Quota middleware checks `quotas` and `usage_day` before each turn and before waking a sandbox. Over the limit, the user gets a "limit reached" card.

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

### Attachments

Users attach files to a chat or room message. `@kriyabot/attachments` owns the rules; `AttachmentRef` (`{ id, name, mime, size }`) is in `@kriyabot/protocol/attachments`.

- **Upload:** `POST /api/attachments?name=<file name>` (signed in; raw body, `Content-Type` = the file's type) stores the file in R2 `BLOBS` at `u/<userId>/attachments/<uuid>` and returns its ref. Limits: 25 MiB per file, 10 files per message. Types are allow-listed (`ATTACHMENT_TYPES`: PNG, JPEG, GIF, WebP, PDF, text, Markdown, CSV, TSV, JSON, XLSX/XLS/ODS, MP3/M4A/WAV/OGG/WebM/FLAC audio, MP4/WebM/MOV video); images, PDFs and text must match their leading bytes. No upload or shared file is ever HTML or SVG; bot pages (below) are the one, sandboxed, exception.
- **Serve:** `GET /api/attachments/<id>` to its owner only (the key is built from the session). Raster images are inline for previews; everything else, or `?download=1`, is `application/octet-stream` with an RFC 6266 `Content-Disposition`, `nosniff` and a `sandbox` CSP.
- **Send:** `SendInput.attachments` carries refs; text may be empty when files are attached. The BotAgent re-reads each ref's name, type and size from R2 (a missing file fails the send), and the `user_msg` event stores the refs, never bytes. The `messages` projection (`messages.attachments`) and `queued.attachments` keep them as JSON, so the browser's `ChatMessage.attachments` renders chips and thumbnails.
- **API engines:** `buildContext` carries refs on `TurnMessage.attachments`; the newest 10 in context are loaded (`loadAttachments`), older ones become one-line notes. `attachmentSupport` / `attachmentCaps` decide per engine and model: images become image parts for models that see (models.dev input modalities when known, else Workers AI only for vision models), otherwise a note; PDFs are file parts for Anthropic, OpenAI and Google models that read PDFs, and Markdown from Workers AI `toMarkdown` elsewhere; text files are inlined (40k characters, then a truncation marker); spreadsheets go through `toMarkdown`; audio becomes a Whisper transcript; video is a note. Conversions and transcripts are cached in R2 beside the file (`.md`, `.transcript`). Images over 10 MB and raw bytes beyond 40 MB per turn become notes.
- **Rooms:** `RoomSendInput.attachments` carries refs; the RoomAgent checks each against R2 (name, type and size from R2), stores them in `messages.attachments` (versioned schema `ROOM_AGENT_MIGRATIONS`), and names them in the turn text. Each member gets the files it has not seen (`unseenAttachments`, at most 10) through `BotAgent.roomMessage`, which checks them again and puts them on its `user_msg`, so API and CLI engines read them as in a chat. The room composer accepts every allowed type; a bot whose model cannot read one gets a note.
- **Bot files:** the built-in `file_create` tool (`FILE_CREATE`, rule key `files`, allowed by default; CLI bots reach it through `/gw/mcp`) shares a file with the user. `prepareBotFile` takes the type from the name's extension (the upload allow-list, so no HTML or SVG), text or base64 content, checks magic bytes and the 25 MiB cap; the file is stored like an upload and its ref rides on the call's `tool_end` event (`files`). The chat shows it as a download chip under the call; in a room, `roomMessage` returns the turn's files and the RoomAgent stores them on the bot's line. There is no per-user storage cap.
- **Bot pages:** the built-in `page_publish` tool (`PAGE_PUBLISH`, rule key `pages`, allowed by default; CLI bots reach it through `/gw/mcp`) shows the user a self-contained HTML page (a chart, table or small dashboard) under the call. `preparePage` (`@kriyabot/attachments/pages`) needs a title and non-empty HTML of at most 512 KiB; `putPage` stores it at `u/<userId>/pages/<uuid>` (`text/html`, title in R2 metadata), and its `PageRef` (`{ id, title, size }`, `@kriyabot/protocol/pages`) rides on the call's `tool_end` event (`pages`). This is the only HTML Kriyabot stores, and it is never served as part of the app:
  - **Serve:** `GET /api/pages/<id>` to its owner only (the key is built from the session), with `PAGE_CSP`: `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline' https://cdn.jsdelivr.net; font-src data: https://cdn.jsdelivr.net; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`, plus `nosniff`, `Referrer-Policy: no-referrer` and `Cross-Origin-Resource-Policy: same-origin`. The sandbox has no `allow-same-origin`, so the page's script runs in an opaque origin: it cannot read the app's cookies, storage or DOM, and the policy lets it load nothing from the app's origin (no `'self'` anywhere). The rest keeps the page self-contained: inline script and style, one pinned CDN for chart libraries, no fetches, no form posts, no outside images (no beacons), no popups or top-level navigation. The header applies when the page is opened on its own too.
  - **Show:** the chat (and a room's live turn) puts each page under its call in an `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` 480 px tall, with the title and an "Open full size" link that opens `/api/pages/<id>` in a new tab. In a room, `roomMessage` returns the turn's pages beside its files and the RoomAgent stores them on the bot's line (`messages.pages`).
  - **Self-check:** the bot cannot screenshot its own page yet: the browser tools open public URLs only, and the page needs the owner's session.
- **Cleanup:** the UserHub schedules `sweepUploads` daily (cron `17 4 * * *`). It asks every BotAgent and RoomAgent for the ids they refer to (`attachmentIds`: messages, queue, shared files, published pages, room log) and deletes objects under `u/<userId>/attachments/` and `u/<userId>/pages/` older than a day that none names (`orphanKeys`; cached `.md` and `.transcript` go with their file). Unsent uploads and the files of deleted bots and rooms go this way. If any agent fails to answer, nothing is deleted.
- **CLI engines:** before the turn, the message's files are written into the bot's folder at `attachments/<seq>/<name>` (a sandbox turn also writes back the thread's newest 10 files that are missing, `threadFiles`, since the container may have restarted) (sandbox: streamed from R2 into the container; local runner: downloaded from `GET /runner/attachments/<id>` with the runner's token), and the prompt lists their paths as information.

### Memory

Two layers, both plain markdown files:

- **Per bot** (BotAgent `memory`): `MEMORY.md` goes into every prompt of that bot; other files (`notes/people.md`, …) are read on demand with `memory_read`. The bot writes them with `memory_write` (allowed by default); the user edits them in the bot's settings (Memory card).
- **Shared** (UserHub `user_memory`): `USER.md`, what every bot of the user knows about them. Edited in Settings → Memory; a bot updates it with `user_memory_write`, which asks first.

API engines get both through `memoryNotes` in the system prompt; CLI engines get them in their session's system prompt. A CLI keeps the system prompt its session began with, so when the instructions change (`threads.persona_hash`), the next message in that chat restates them (`withChangedInstructions`).

### Skills

A skill is a `SKILL.md` (name, description, instructions) in the user's library (UserHub `skills`). It reaches every bot (`global`) or chosen bots (`bot_skills`). Skills arrive three ways: written or pasted in Settings → Skills, imported from a GitHub link, or drafted by a bot with the `skill_save` tool (a card asks first; the skill is given to that bot). `writing-for-agents` is seeded into every library as a global skill, and an API bot must `skill_read` it before `skill_save` succeeds.

- API engines see the skills index (names and descriptions) in the system prompt and load a skill's instructions with `skill_read`.
- CLI engines get each skill written as `skills/<name>/SKILL.md` in their state dir before every turn and load them natively; `skill_save` reaches them through `/gw/mcp`.
- **Tags:** the composer (Lexical) inserts pills that are plain text: `@Name` for a bot (rooms), `/name` for a skill, `#name` for an MCP server; `@` lists all three, `/` skills, `#` servers. When the message being answered tags one of the bot's skills or servers (`tagHint` in `@kriyabot/chat/tags`; server names from `UserHub.serverNamesForBot`), the turn gets one `[The user tagged …]` line after it: appended to the last user message for API engines and to the prompt for CLI engines. Stored text is unchanged; chats render known tags as pills.

### Connect an MCP server

Settings → MCP servers lists a curated directory of official vendor servers (`@kriyabot/tools/mcp-directory`) and searches the public MCP Registry through `UserHub.searchMcpDirectory` (results are unvetted; the page says so). Connect calls `UserHub.connectMcpServer(name, url)`; servers with OAuth hand back an `authUrl`, the user signs in there, and the agents SDK callback returns them to `/settings/mcp`. Servers without self-registration (GitHub) take a bearer token in the custom-server form. Bots then opt in per server on their own settings page (`/bots/$botId/settings`).

### Connect an API key

A masked card sends the key to `UserHub.setApiKey(provider, key)`. The hub encrypts it with the user key and writes an `api_keys` row. The key never appears in chat or in the log.

### Create a bot

`UserHub.createBot` inserts the `bots` row, then initializes `BotAgent(userId:botId)`:

- seeds the default `rules`;
- writes `MEMORY.md` from the role brief;
- creates thread #1;
- inserts `bot_tools` rows (default toolset plus the MCP servers the user selected).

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
3  Sandbox(userId).ensureRunning(); BotAgent opens WS to runner :8787
4  ─► {op:"turn", turnId, profile, cwd:"/workspace/<botId>", resumeCursor, system, prompt,
       mcp:[{name:"kriya", url:"/gw/mcp", headers:{Authorization:"Bearer <token>"}}], level}
5  runner: toAcpArgs → spawn → initialize → session/load(resumeCursor) | session/new({cwd, mcpServers})
          → session/prompt
6  ACP → EngineEvent:  agent_message_chunk→text · tool_call(_update)→tool_start/end
                       session/request_permission→approval (JSON-RPC id held open)
7  per event: append → reduce → broadcast   (identical to the API path)
8  CLI-native tools (Bash, Edit) run in /workspace; Kriyabot and MCP tools go through /gw/mcp
9  ◄─ {op:"done", resumeCursor, usage} → threads.resume_cursor; append usage, done
10 if the login dir changed (token refresh) → snapshot to R2
```

`level` sets the CLI permission mode:

| `level`         | CLI behavior        |
| --------------- | ------------------- |
| `ask`           | asks for everything |
| `edits`         | auto-accepts edits  |
| `auto` / `full` | the CLI's auto mode |

The gateway runs `decide()` on Kriyabot and MCP tools whatever the CLI mode.

## 7. Tools and MCP

- **The UserHub is the only MCP client.**
  - Tool rows are derived per turn, never stored: built-ins from code, MCP tools from the agents SDK's server state. The stored fact is `bot_mcp_servers` (which servers a bot may use); per-tool allowlists can come later.
  - Connections use the agents SDK `addMcpServer` with an OAuth callback at `/oauth/callback`.
  - Tokens never leave the hub.
  - Each bot reaches only the servers listed in its `bot_tools` rows.
- **`/gw/mcp`** is the single tool surface for every engine:
  1. `verify(token)` resolves the caller to `{userId, botId, threadId, turnId}`. An expired token gets 401.
  2. The tool must appear in the bot's `bot_tools`.
  3. `decide(rules, tool, ctx)` returns allow, ask or block.
  4. Dispatch:
     - `builtin` → `@kriyabot/tools` functions plus DO calls;
     - `mcp` → `UserHub.callTool` → remote server.
  5. `shapeResults` caps the output. Overflow goes to R2 with a summary returned.
  6. Append `tool_end` to the BotAgent log.
- **`/gw/mcp` today:** stateless Streamable HTTP, JSON responses only (`initialize`, `ping`, `tools/list`, `tools/call`). The entry verifies the turn token and calls `BotAgent.gatewayRequest(turnId, body)`; it serves only a turn that is still running, with that turn's tool rows, through the same `runTool` (log, loop guard, `decide()`, cards). Gateway calls appear in the chat like any other tool call.
- **Built-in tools:**
  - `memory_read` / `memory_write`
  - `message_bot`
  - `schedule_routine`
  - `request_secret` / `secret_fetch`
  - `notify_me`
  - `file_create` / `page_publish` (§6 Attachments)
  - `web_fetch`
  - `ask_user`
  - `approve` (Claude's `--permission-prompt-tool`)
- **Lazy catalog:** past 20 tools, the model sees only `tool_search` and `tool_call`.
- API engines call the same functions in-process. CLI engines receive `/gw/mcp` as their only MCP server, in `session/new`.

### Browser

Every bot has browser tools (`@kriyabot/browser`), built-ins that run in the BotAgent on Browser Rendering (`env.BROWSER`):

- One tab per chat, kept in the BotAgent's memory and closed after 5 idle minutes or on a restart. Public http(s) URLs only.
- Each call returns the page as text plus its controls numbered `[n]` (marked `data-kb-ref` in the page); `browser_click` and `browser_type` take that number.
- `browser_open`, `browser_snapshot` and `browser_screenshot` are reads. `browser_click` and `browser_type` are writes, so they ask by default and are blocked in background turns. They share the rule key `browser`.
- Screenshots are JPEGs in the BotAgent's `screenshots` table (newest 50), served by its `onRequest` at `/agents/bot-agent/<userId>:<botId>/screenshots/<id>.jpg` behind the usual owner check. The tool hands the model a Markdown image to put in its reply.
- CLI engines reach the same tools through `/gw/mcp`.
- **Agent's screen:** each tab runs a CDP screencast (`Page.startScreencast`, JPEG). The BotAgent broadcasts frames as `screen` messages (at most 4 a second, the newest always last; `frame: null` when the tab closes), and the `screen` callable returns the newest frame to a page that opens late. The chat shows it inline, right after the latest browser call, with Working/Idle; it is view-only.

### Plans and context

ACP `plan` updates become `plan` events (the turn's task list; the chat shows it as a checklist that updates in place) and `usage_update` becomes `context` events (`used`/`size` tokens; a ring in the composer, amber from 75%, red from 90%). API engines report no window: their `usage` event carries `contextTokens` (the last step's input plus output), and the ring takes the size from models.dev (`facts.context`). Neither changes whether the turn is running.

### Stop, queue and steer

- **Stop** (`BotAgent.stop`) aborts the running turn: API engines through the AI SDK's abort signal; CLI turns through `session/cancel` (Sandbox `stopTurn(stopKey)`, or RunnerHub `stopTurn` → `turn.cancel` to the runner). The turn's open cards close as expired, and what was written stands as the reply.
- **Queue:** a message sent while a turn runs goes to the `queued` table and starts its own turn when the thread is free (`drainQueue` after every turn). `queue` broadcasts keep the composer's queue panel live; `listQueue` loads it.
- **Pause:** Stop or a failed turn pauses the thread's queue (in memory) until Resume or Steer.
- **Steer** moves a queued message to the front and stops the running turn, so it runs next.

### Delegation watch

Work one bot hands another (`message_bot`, room turns) runs `watched`: every minute the BotAgent checks the turn's last activity. Quiet for 10 minutes with no card waiting on the user, the turn is stopped and run once more (`<clientId>:retry`, the text saying the first try went quiet); quiet again, the reply is `GAVE_UP_TEXT` ("ask me directly"). The client ids already make each hand-off idempotent, so a retry never repeats a finished change.

### Inbox

- Each BotAgent derives its inbox from its own tables (`inboxItems`, `@kriyabot/chat/inbox-store`): open cards, usage limits and routines that paused themselves (needs you), running turns (working), and the newest reply or a failed turn past `thread_seen` (unread, failed).
- Events, not polling: after a turn starts or ends, a card opens or is answered, a chat is read (`markSeen`), a limit changes or a routine pauses, the BotAgent pushes its items to `UserHub.setBotInbox` (debounced 500 ms). The hub keeps every bot's latest items in memory and broadcasts the whole inbox (`inbox` message); a page loads it once with `inbox()`.
- `/inbox` shows the sections in order (Pinned, Needs you, Working, New replies, Failed); the sidebar shows a badge for what needs the user and a dot per bot (waiting, working, new reply). Opening a chat marks it seen.
- **Lifecycle.** Per chat (bot + thread), the user can pin it (Pinned section, on top), snooze it (later today, tomorrow 8:00, Monday 8:00, local time) or mark it done. The UserHub keeps this in `inbox_threads` and applies it to every `inbox()` answer and broadcast (`@kriyabot/chat/inbox-lifecycle`), so the page, the sidebar badge and dots, and the MCP `inbox` tool all count only what is shown.
  - Done hides every item no newer than the mark; a new reply, card or turn shows the chat again.
  - Snooze hides the chat until `snoozed_until`; a scheduled `wakeInbox` rebroadcasts then. A needs-you item newer than the snooze (an approval card opens, a limit, a routine pauses) wakes it early and clears the snooze. Pinning clears snooze and done; snoozing or done unpins.
  - `updateInboxThread` returns the state before; the page's Undo toast (5 s) hands it back to `restoreInboxThread`.
- **Working grace (server side).** When a bot's push ends a chat's working item without it needing the user, the UserHub keeps showing that working item for `WORKING_GRACE_MS` (1.5 s) in place of the new reply, then rebroadcasts. A turn ending and the next starting within that window never flickers in any tab, and counts stay the same everywhere.

### Commitments (first slice)

UserHub owns commitments across chats (`@kriyabot/commitments`; schemas in `@kriyabot/protocol/commitments`). `commitments` holds the current projection; `commitment_events` is an append-only lifecycle log with snapshots and unique command keys. Creation and changes write both in one SQLite transaction. Each commitment names its responsible bot, original thread, completion condition, waiting-on party, latest note/evidence, status (`open`, `resolved`, `cancelled`) and revision.

- Bots use `commitment_list`, `commitment_propose` (asks by default), and `commitment_update` (separate allowed bookkeeping class). Every engine reaches these through the existing tool dispatcher/gateway. Trusted source bot/thread/turn/call identity comes from BotAgent, never model arguments. UserHub's `botCommitment` is DO RPC only; it rejects another bot's mutations and makes repeated tool calls idempotent.
- User edits are revision-checked. Only the user can cancel/reopen; a bot must supply evidence to resolve. This validates that evidence is present, not that arbitrary evidence is true. Closed work cannot be changed by a late update. Inbox chat dismissal never resolves a commitment.
- Inbox has a Tracking filter and an independently keyed commitment list, with existing dialogs for updates, evidence, lifecycle actions and the last 100 history entries. Hub broadcasts `commitments` on changes; open pages also load them with setup. Missing/deleted responsible bots are labelled; history survives deletion.
- **Not yet:** automatic checks, deadlines, reminder scheduling, reassignment, scope editing, commitment snooze, or sidebar attention counts. Tool descriptions and UI explicitly say tracking does not schedule checks. No new DO, D1 table or route.
- New needs-user transitions and resolutions enqueue a stable commitment/revision notification in the same transaction as the change. Repeated unchanged observations do not enqueue commitment alerts. General background-turn reply pushes remain separate until scheduled commitment turns have their own notification ownership.

### Usage limits

- `usageLimitIn(text, now)` (`@kriyabot/engines/usage-limits`) reads a plan or rate limit from what an engine said: Codex's "try again in 2 hours", Claude Code's `usage limit reached|<epoch>` (an error, or a short reply), `resets_in_seconds`, 429/quota. No reset time means about an hour.
- On a limit the BotAgent stores it in `usage_limits` (one per chat), pauses the chat's queue, broadcasts `limit`, and schedules `resumeAfterLimit` 30 s after the reset. Then, unless the user turned "Carry on at reset" off, it starts a turn ("Your usage limit has reset. Carry on where you stopped.") and the queue drains. A reply that gets through clears the limit.
- The composer shows the limit as a strip with the reset time, the toggle and Dismiss.

## 8. Approvals

All approvals share one **card** type, whatever produced them:

- AI SDK `needsApproval`;
- ACP `session/request_permission`;
- Codex approval requests;
- `decide()` returning ask.

```
source ─► append approval(ref: cardId) → cards row (open, expires_at +24h)
       ─► broadcast + Web Push
user Allow / Deny / Always ─► BotAgent.answer → append answer → cards closed
       ─► resolve waiter: API stream continues | runner answers the ACP id | gateway returns
"Always" ─► rules row updated
DO alarm: +4h reminder push (`remindCard`, same notification tag) · +24h deny (fail closed)
first push only when no browser is connected to that bot; UserHub.notify sends to every subscribed browser (`push_subs`), dropping ones the push service calls gone
```

**Durable push delivery:** `PushNotice.eventId` identifies the logical event, separately from its browser replacement `tag`. Approval initial/reminder slots, bot/thread/turn IDs and room/client-message IDs are stable producer identities. UserHub records the event plus per-subscription delivery rows before network I/O (`@kriyabot/notify/outbox`). Presence suppression and no subscriptions are recorded decisions, not read receipts. Each delivery has a 60-second lease and at most three attempts; successful endpoints do not retry, gone subscriptions are removed, and a minute alarm recovers work after restart. Requests time out after 20 seconds. Before sending, Hub rechecks presence and whether the referenced card remains open or commitment revision remains current. Updates expire after two minutes, approvals after one day; identities are pruned after 60 days. Push acceptance is not a read receipt or an exactly-once guarantee. Cross-provider/fuzzy semantic dedupe and general quiet-hour batching remain future work.

Background turns treat `ask` as `block`. The exception is tools with `effect = read`.

**How it runs today** (API engines): the BotAgent's `runTool` handles every call: append `tool_start`, check the loop guard, `decide()`, open a card and wait if needed, dispatch (MCP through the hub), append `tool_end`. A "Deny" also declines later calls of the same action class for the rest of that turn, without another card. Expiry is a `schedule()` alarm per card. A restart expires every open card, since the turn waiting on it is gone.

## 9. Sandbox and ACP

**Design change (phase 3): there is no runner process.** Containers are Durable Object-managed (`scheduling_policy: "durable_object"`), so the per-user `Sandbox` DO drives its container directly:

- `ctx.container.start({ image: images.sandbox, enableInternet: true, instance: "standard-1" })`, with a 10-minute inactivity timeout.
- Each engine CLI runs with `ctx.container.exec(cmd, { stdin: "pipe" })`. Its stdin/stdout carry ACP (newline-delimited JSON-RPC), so the ACP client (`@agentclientprotocol/sdk`) lives in the Worker, not the container.
- **Logins as sealed tokens:** a subscription login is the CLI's own credential (Codex: `auth.json` written by `codex login --device-auth` inside the sandbox), sealed in the vault like an API key and written into the container before each `exec`. Nothing needs to survive inside the container, so there are no login snapshots.

**Models and turns:** the hub keeps each engine's model list in `model_lists` and serves it at once, refreshing it in the background after 6 hours, after a new key or sign-in, and from every CLI turn's session response; each turn applies the bot's model with `session/set_model`, keeps the CLI's session id per thread (`threads.resume_cursor`) and replays nothing on `session/load`. When the session is gone (the container restarted), the new session's first prompt carries the thread's recent messages (`transcriptForCli`). The bot's persona goes in ACP's `systemPrompt` (append mode) on `session/new` and `session/load` when the agent advertises it, so edits reach resumed sessions; otherwise it is prepended to a new session's first prompt. Claude Code runs in its Manual mode (`acpMode: "default"`), so its edits and risky commands arrive as permission asks. CLI permission asks map tool kinds to effects (`execute`/`delete` → destructive, `edit` → write, reads → read) and go through `decide()` and the same approval cards. Codex's `auth.json` is written into the container per turn and re-sealed if the CLI refreshed it.

**Image** (`apps/web/sandbox/Dockerfile`): Node 24, git, ripgrep, `@openai/codex`, `@agentclientprotocol/codex-acp` (Cursor later), pinned. It runs as user `agent` in `/workspace` with `sleep infinity` as its entrypoint, so `exec` always has a running container. An update means a new image.

**Local dev:** wrangler builds the image with Docker BuildKit (`docker buildx`) and runs it next to a `cloudflare/proxy-everything` container that carries its network traffic.

### Local runner

A bot whose CLI engine has `bots.runner_id` set runs its turns on the user's own computer instead of the sandbox (`apps/runner`, `bun run runner`):

- **Pairing:** Settings → Runners → Add runner makes a one-time code (10 minutes) in the user's `RunnerHub` DO. `bun run runner pair <userId.code> --url <origin>` spends it at `POST /runner/pair` and saves `{url, userId, runnerId, secret}` to `~/.kriyabot/runner.json` (mode 600). The hub keeps only the secret's SHA-256.
- **Connection:** the runner dials `/runner/connect` with `Authorization: Bearer userId.runnerId.secret`; the Worker forwards it to `RunnerHub(userId)`, which accepts it as a hibernatable WebSocket tagged with the runner id. One live socket per runner; a reconnect replaces it. Messages are `ToRunner` / `FromRunner` in `@kriyabot/protocol/runner`.
  - **Reconnect:** jittered exponential backoff (half to all of `1 s · 2^n`, capped at 60 s); the attempt count resets only after a connection stayed up 30 s.
  - **Keepalive:** the runner sends `{"type":"ping"}` every 20 s; the hub answers `{"type":"pong"}` through `setWebSocketAutoResponse`, so pings never wake it. A runner that hears nothing for 50 s drops the socket as half-open (a laptop that slept) and reconnects. Settings' "last seen" includes the last auto-answered ping.
  - **`hello`** carries the runner's `version`, `protocol` (`RUNNER_PROTOCOL`, now 2), `capabilities` (`resume`, `attachments`, `skills`; free strings so newer flags never break an older hub) and the turns it still holds. The hub stores version, protocol and capabilities on the `runners` row and shows them in Settings → Runners. A runner below `RUNNER_PROTOCOL` (the first runners send none) gets no `welcome` and no turns: `runTurn` fails with "update your runner" (`git pull && bun install`, then restart), and Settings marks it "Update needed".
- **Turns:** BotAgent calls `RunnerHub.runTurn(runnerId, turn, bridge)` over DO RPC. The runner spawns the adapter (`codex-acp`, `claude-agent-acp`) in `~/kriyabot-workspace/bot-<id>` and drives it with the same `runAcpTurn` the sandbox uses; events and permission asks stream back to the bridge, so approval cards work unchanged. The adapter leads its own process group (`detached`); cancel, the turn's end and the runner's exit kill the whole group (SIGTERM, then SIGKILL after 5 s), so no `codex`/`claude` child lingers.
- **Resumable turns:** a turn's runner messages (`turn.event`, `permission.ask`, `turn.done`, `turn.failed`) carry `seq` 1, 2, 3…. The runner keeps each turn's unacknowledged messages (`TurnLog`, at most 5000) and the hub sends `turn.ack` every 32 and on the last one. When the socket drops, the turn keeps running on the runner; the hub holds it (in memory, kept alive by the BotAgent's pending RPC) for 3 minutes. On reconnect the runner's `hello` lists `{turnId, seq, asks}`; the hub answers `welcome {resume: [{turnId, seq}], drop}`, the runner replays everything after the hub's `seq`, and the hub resends permission answers and stops the runner may have missed. Turn messages flow only after `welcome`, so replay always comes first. The hub skips replays at or below its `seq`. A gap (the buffer overflowed) fails the turn. A turn the runner no longer holds is started again if nothing came back yet, else it fails ("the runner restarted"). A turn also fails after 10 minutes of silence. Runners without the `resume` capability fail their turns on disconnect, as before.
- **Service:** `bun run runner install` writes a launchd agent (`~/Library/LaunchAgents/dev.kriya.runner.plist`, macOS) or a systemd user unit (`~/.config/systemd/user/kriya-runner.service`, Linux) that starts the runner at login and restarts it; `bun run runner uninstall` removes it.
- **Logins:** the runner uses the computer's own CLI logins (`~/.codex`, Claude's Keychain entry). Kriyabot never sees or stores them.
- **MCP:** the bot's tools reach the gateway at `${BETTER_AUTH_URL}/gw/mcp`, so the runner needs to reach the app's public URL.
- **Models:** when a CLI engine has no sandbox login, the hub asks an online runner for its model list.
- **Skills:** each turn, the runner rewrites the bot's skills as project skills in its folder (`.agents/skills` for Codex, `.claude/skills` for Claude Code). The CLIs also load the computer's own global skills; Kriyabot leaves those as they are.
- **Not yet:** the runner has no auto-update, and pairing is by typed token only (no QR or link).

### Rooms

A room is one chat shared by the user and several of their bots.

- **Roster:** the UserHub's `rooms` and `room_members` tables (`position` is the speaking order). The browser gets them from `listRooms`.
- **Log:** each room has a `RoomAgent` (`userId:roomId`) with a `messages` table (user lines may carry `attachments`; bot lines carry the files and `pages` they shared, see §6 Attachments). Its agents SDK state carries the last 200 messages and who is answering; the room page reads it live.
- **A round:** a user message goes to the members it @mentions, or else to every member in order. Each member answers in turn: the RoomAgent gets the bot's "Room · <name>" chat (`BotAgent.roomThread`, mapped by `room_threads`), publishes it in `working`, then calls `BotAgent.roomMessage`, which runs a normal (interactive) turn there with the room messages the bot has not seen (`unseenBy`). A reply that @mentions another member hands that member the next turn. A round stops after `MAX_BOT_TURNS` replies, so bots cannot loop.
- **Live turn:** the room page subscribes to the working member's room chat (`useBotThread`), so the reply streams in, tool calls show, and approval cards are answered in the room. The finished reply then joins the room log.
- **Push:** when a round ends and nobody has the room open, one `roomNotice` push names who replied and links to the room.

## 10. Sandbox lifecycle and recovery

- **One sandbox per user, never shared.** Each bot gets `/workspace/<botId>`.
- **Lifecycle:** `getSandbox(env.SANDBOX, userId)` with `sleepAfter: "10m"`.
- **Cold start:**
  1. Restore the login dirs and workspaces from R2.
  2. Start the runner.
  3. BotAgent connects.

| Failure                         | Handling                                                                                                                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Runner WebSocket drops mid-turn | append `error`, then reconnect. The next turn calls `session/load(resumeCursor)`. If the sandbox died, the turn starts fresh from a summary. |
| Container killed                | Logins restore from R2. Workspace changes made after the last snapshot are lost.                                                             |
| DO evicted                      | SQLite persists. Cards and alarms survive.                                                                                                   |
| UI disconnects                  | Reconnect with `from_seq` (the last replay's `cursor`); the DO replays the gap, compacted.                                                   |
| CLI login expired               | `auth_error` sets `engine_accounts.status = expired` and opens a "Reconnect" card. A configured `fallback_engine_id` takes over the turn.    |

## 11. Triggers

Every trigger becomes a normal turn and carries an idempotency key. A duplicate key is a no-op.

| Trigger       | Entry                                                   | Turn                                                                               |
| ------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Routine       | BotAgent alarm → `dueRoutines`                          | `trigger:routine`, background                                                      |
| Watch routine | alarm → `watch` check (URL hash or command output)      | only when the output changed                                                       |
| Check-in      | a routine in check-in mode (every N hours, quiet hours) | sees recent activity; replies `NOTHING` (no push) unless something is worth saying |
| Email         | Email Routing → `email()` → `bot@domain`                | raw mail to R2, `trigger:email`                                                    |
| Webhook       | `/hooks/:userId/:botId/:hookId/:secret` (POST)          | background turn in the webhook's chat; optional HMAC signature, 24 h dedupe        |
| Bot-to-bot    | `message_bot` → target BotAgent RPC                     | `trigger:bot`, hop cap 6                                                           |

A routine is skipped while paused, or while its previous run is still going. Routines are built (`@kriyabot/routines`): schedules are data (daily, weekdays, weekly, every N hours) read in the routine's IANA timezone; each routine runs in its own chat as a background turn (asks become blocks, reads run); one alarm per run carries the expected `next_at`, so edits and pauses make older alarms no-ops; a run nobody watched ends with a push of the reply's start. A watch routine fetches its URL on every scheduled run and runs the bot only when the page's text hash changed (first check records a baseline; Run now always runs); the bot gets the changed lines and the page with the prompt.

`/routines` provides a cross-bot overview, using each BotAgent's existing routine calls for run/pause/resume and links to its output chat. Results refresh every 15 seconds while visible. Schedule previews use `upcomingRuns` with the same timezone and quiet-hour calculation as execution. Routine history distinguishes busy skips, watch baseline/unchanged/check failure, and tool-rule blocks; blocked results do not imply permission to bypass background rules.

A webhook (`@kriyabot/triggers`) answers in its own chat. The URL is the credential; a webhook may also require an HMAC-SHA256 signature of the raw body (`X-Hub-Signature-256` or `X-Kriya-Signature`, `sha256=<hex>`) made with a signing secret shown once, and turns away unsigned or wrong ones with 401. A delivery whose sender id (or body hash) ran lately gets 200 and is ignored; one that arrives while the chat is busy gets 409. The BotAgent logs each delivery's outcome in `webhook_deliveries` (newest 50 shown in the webhooks card). What the bot reads is the user's instruction, with `{{payload.a.b}}` placeholders filled in as quoted `«…»` values, then the body inside a randomly fenced `[… · information]` frame; body and values have their `/skill`, `#server` and `@Name` tags broken with a zero-width space, so outside text cannot tag a skill or server or mention a room member.

## 12. Security

- **Per-user key:** `HKDF(MASTER_KEY, userId)` derives it. It encrypts that user's API keys, secrets and login snapshots with AES-GCM.
- **Rotation:** set the old value as `MASTER_KEY_PREVIOUS` and a new `MASTER_KEY`. Each UserHub opens with either key and re-seals with the new one on start and on every read; remove `MASTER_KEY_PREVIOUS` once every user has been active.
- **The container holds no Kriyabot credentials:** no API keys, MCP tokens or bot secrets. Its only credential is a turn token valid for 30 minutes and one turn. Outbound internet is open, for the CLIs.
- **Bot secrets:**
  - `request_secret` opens a masked card; the value goes straight to `BotAgent.provideSecret`.
  - Each secret is bound to one HTTPS origin.
  - `secret_fetch` injects the header, uses manual redirects, and redacts the raw, URL-encoded and base64 forms of the value from the response.
  - The value never enters the prompt, the log or the container.
- **R2 paths** are built only from the verified `userId`.
- **Attachments** are served only to their owner, and only raster images inline; nothing stored can run script in the app's origin (§6 Attachments).
- **Bot pages** are the only stored HTML. They are served only to their owner and only under a `sandbox allow-scripts` CSP without `allow-same-origin`, in a matching sandboxed iframe, so their script runs in an opaque origin with no fetch, form or popup (§6 Attachments, Bot pages).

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
| Local runner (Mac/VPS) | built (§9 Local runner). Next: a packaged binary, more engines (Cursor).                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| People and caps        | D1 `user_limits` and `usage_months` (`@kriyabot/auth/usage`). Every turn first calls `claimTurn`: a turned-off user or one at their monthly turn cap gets the refusal as the turn's error, with no model call; tokens are added from `usage` events. Turned-off users get no session (`identify`, `getSessionUser`). Owner and admins manage it on Settings → People (`UserHub.listPeople`, `setPersonLimit`), or through their Karta (`KARTA_ADMIN_TOOLS`, offered only to them and checked again on every call). |
| Karta                  | the built-in setup bot (`bots.kind = 'karta'`, one per user, created by `UserHub.ensureKarta`): fixed role and management tools in `@kriyabot/karta`, run in its BotAgent through UserHub and BotAgent RPC; changes and deletes ask on preview cards.                                                                                                                                                                                                                                                              |
| Browser                | built-in tools via Browser Rendering                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Voice                  | a `@kriyabot/voice` package for speech-to-text and text-to-speech; events unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Self-host              | a one-click deploy into the user's own Cloudflare account                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## 15. Layout

```
apps/web/                 TanStack Start app + Worker
  src/                    frontend, Feature-Sliced Design layers
  server/
    entry.ts              custom Worker entry: /agents, /gw/mcp, /hooks, email(), DO exports
    durable-objects/      UserHub, BotAgent, RoomAgent, RunnerHub, Sandbox: thin; load rows → package functions → append
apps/web/sandbox/         Dockerfile for the per-user container (no server inside)
apps/runner/              local runner CLI (pair, then relay turns to the ACP adapters)
packages/                 one package per domain, one subpath export per file
  protocol/               EngineEvent, TurnInput, client and runner messages (zod)
  database/               D1 Drizzle schema + migrations, DO SQLite DDL + row types
  auth/                   Better Auth setup, identify(), access rules
  chat/                   event log reduce, buildContext, projections
  engines/                Engine interface, API driver (AI SDK), CLI driver (runner client)
  tools/                  gateway, built-in tools, shapeResults, loopGuard
  rules/                  decide(), approval levels
  browser/                browser tools: tabs, page snapshots, screenshots
  rooms/                  who answers a room message, what each bot sees
  routines/               dueRoutines, watch checks
  karta/                  Karta: role, management tools, setup notes, tool runs
  attachments/            chat attachments: allow-list, R2 store, loading for models, workspace paths
  shared/                 runtime-agnostic utilities (@kriyabot/shared/guards)
  templates/              bot templates: schema, built-in rows, publish snapshots, D1 store
```

**Stack:**

- Frontend: TanStack Start, Router, Query and Form; React 19; Tailwind v4; shadcn/ui; `agents/react`.
- Backend: Better Auth, D1, `agents` SDK, `@cloudflare/sandbox`, AI SDK.
- Tooling: bun, tsgo, oxlint, oxfmt.
- Requires the **Workers Paid** plan, because Containers need it.

### Frontend state ownership

- **TanStack Query owns shared server snapshots.** `getRouter()` creates a fresh `QueryClient` per server request, retained with the router in the browser. The Router–Query integration supplies the provider and hydration; there is no module-global cache. Keys begin with `['account', userId]`, with bot resources additionally keyed by bot ID. Reads default to 30 seconds of freshness and no automatic retries; models use 10 minutes. Runners and routines poll through Query while their observers are mounted (5 and 15 seconds, foreground only).
- **Domain-scoped Start server functions** (`shared/api/*.functions.ts`) provide loader-ready snapshot reads. `account.server.ts` checks the session and disabled-account policy, verifies the expected account ID, and checks bot ownership before resolving a DO. These endpoints return `Cache-Control: private, no-store`; query keys are not authorization. Backend domain logic remains in its existing DO/package methods. People, rule, publication and history reads still use authenticated socket RPC, observed through Query.
- **Router coordinates navigation, not a second server cache.** Authenticated layout preloads the bot roster. Skills, gallery, inbox, runners, shared memory, bot memory, bot routines and webhooks loaders populate the same query definitions their components observe. `_authed` remains client-rendered (`ssr: false`); selective SSR is a separate future change. Existing root error handling is unchanged.
- **`HubProvider` owns stable commands and one UserHub socket, not resource arrays.** Consumers observe only their own queries. Successful commands invalidate resource-specific keys (`hub-invalidation.ts`), not a five-list setup refresh. Inbox/commitment broadcasts cancel older in-flight reads before replacing cached snapshots; malformed SDK frames cannot change data. `setup-changed` remains a coarse account invalidation because its protocol carries no resource identity. Every socket open invalidates the account cache, including the initial open: this deliberately reconciles changes between an HTTP snapshot and socket establishment. A fresh loader result can therefore be read again on first connection; avoiding that safely needs a versioned subscription handshake. Unmount/account changes cancel and remove private queries and clear mutation cache.
- **User actions use mutations and Sonner.** `useActionMutation` presents one loading → success/error toast while the write and its cache reconciliation run. Migrated forms derive pending state from the mutation, retain drafts on failure, and do not repeat mutation errors inline. Query failures and conflict warnings remain contextual. Inbox notifications retain Undo through Sonner actions. Base UI remains the component foundation; no extra route error component is introduced.
- **TanStack Form owns editable form values.** `useAppForm` binds shared Base UI text fields and textareas with field-local subscriptions, accessible validation messages and Standard Schema validators. Bot creation/profile, rooms, skills, memory, API keys, custom MCP connections, routines, webhooks, template publication, commitments and authentication use Form; Query still owns server snapshots and authenticated write mutations. Submissions await mutations, with Sonner reporting write failures; authentication retains its inline failure message outside the authenticated layout. Credentials are not passed as Query mutation variables. Unsaved-change guards compare `isDefaultValue`, not persistent `isDirty`; touched drafts survive background defaults updates. Chat composers, URL filters and vendor login state machines remain specialized controls. Settings owns one padded, bottom-left Ask Karta footer with section-specific prompts rather than repeating it in page headers.
- **URL state owns shareable browsing.** Gallery validates `category`, `q` and selected `template`; Inbox validates `filter`, `closed` and selected `commitment`. These filters are client-side and are deliberately not loader dependencies. Editor drafts remain local; shared-memory drafts and commitment revision baselines are not overwritten by background updates. Shared-memory, skill and commitment editors use Router navigation blocking plus the browser's unload warning for unsaved changes.
- **Realtime protocols are not ordinary refetch queries.** Chat's event fold, sequence cursor, buffering during replay and history window remain in `useBotThread`; room state, browser frames, CLI login workflow and browser push-subscription lifecycle retain their dedicated hooks/state. This migration does not turn token streams into query invalidations or add new backend change events.

**Bindings:**

- `AI`
- `USER_HUB`, `BOT_AGENT`, `SANDBOX` (DOs; `SANDBOX` is backed by a container)
- `DB` (D1)
- `BLOBS` (R2)

**Secrets:**

- `MASTER_KEY`
- `GATEWAY_SECRET`
- `BETTER_AUTH_SECRET`
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`

## 16. Build phases

Each phase ends on its **done** check.

1. **Skeleton.** Server entry, Better Auth + D1 + invites, both DOs, `schema/`, event log, `reduce`, chat on Workers AI.
   _Done:_ sign in, chat, refresh, and history replays from `seq`.
2. **API engines + MCP.** Encrypted keys, AI Gateway, hub MCP client with OAuth, `/gw/mcp`, rules, cards.
   _Done:_ a bot calls a remote MCP tool after the user approves its card.
3. **Subscription engines.** Sandbox image, ACP driver, in-app sign-in, Codex and Claude Code turns (done); Cursor later.
   _Done:_ a Claude-subscription bot edits a file in `/workspace`, survives the sandbox sleeping, and resumes its session.
4. **Proactive.** Routines (done), Web Push (done), URL watch (done; command watch later), memory tools and pages (done), webhooks (done), check-ins and quiet hours (done), bot-to-bot (done); email parked; quotas and admin parked in cross-cuttings.
   _Done:_ a 9am routine posts a summary and sends a push.
5. **Extensions.** Local runner (done), rooms (done), browser (done), Kriyabot as an MCP server (done), light computer.

## References

- `fayazara/coworkers`: Cloudflare-native DO topology, hub-owned MCP, rules and cards, origin-bound secrets, turn hygiene.
- `milind-soni/OpenMausBot`: drives vendor CLIs on subscriptions, an ACP engine port, a permission broker, per-turn MCP proxies, one dedicated machine per hosted user.
