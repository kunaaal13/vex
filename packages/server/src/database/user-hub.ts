import { parseBotLook, VECTOR_ORB } from "@vex/core/bots/avatars"
import type { Bot } from "@vex/core/bots/schema"
import { Commitment } from "@vex/core/commitments/schema"
import { EngineChoice, EngineFailureReason } from "@vex/core/engines/status"
import type { InboxThreadState } from "@vex/core/inbox/schema"
import type { Project } from "@vex/core/projects/schema"
import {
  ActionCategory,
  legacyStandingTargets,
  PermissionEffect,
  PermissionScope,
  type StandingPermission,
  StandingPermissionSource,
} from "@vex/core/protocol/permissions"
import type { Skill } from "@vex/core/skills/schema"
import { ApiKeyProvider } from "@vex/core/vault/key-schema"
import { z } from "zod"

import type { Migrations } from "../lib/sqlite/migrations"
import { MEMORY_REVISIONS_DDL } from "./memory-revisions"

/** UserHub SQLite (one per user). Append-only; see `applyMigrations`. */
export const USER_HUB_MIGRATIONS: Migrations = [
  `CREATE TABLE bots (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    engine_id TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `ALTER TABLE bots ADD COLUMN avatar TEXT NOT NULL DEFAULT 'blue-rectangle'`,
  // Sealed with the user's derived key; see @vex/vault. AAD is `api_keys:<provider>`.
  `CREATE TABLE api_keys (
    provider TEXT PRIMARY KEY,
    ciphertext BLOB NOT NULL,
    iv BLOB NOT NULL,
    last4 TEXT NOT NULL,
    added_at INTEGER NOT NULL
  )`,
  // Which of the user's MCP servers a bot may use. Server ids are the agents SDK's own.
  `CREATE TABLE bot_mcp_servers (
    bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL,
    PRIMARY KEY (bot_id, server_id)
  )`,
  // Single tools switched off for a bot on a server it may use. Tools are on unless listed here,
  // so tools a server adds later are available without a visit to the bot's settings.
  `CREATE TABLE bot_mcp_tools_off (
    bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    PRIMARY KEY (bot_id, server_id, tool_name)
  )`,
  // Each engine's last model list (JSON ModelInfo[]), served at once and refreshed in the background.
  `CREATE TABLE model_lists (
    engine_id TEXT PRIMARY KEY,
    models TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  )`,
  // Browsers that asked for Web Push. One row per browser; dropped when the push service says gone.
  `CREATE TABLE push_subs (
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  // The user's skill library (SKILL.md: name, description, instructions).
  `CREATE TABLE skills (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    body TEXT NOT NULL,
    source TEXT,
    global INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // Skills given to one bot (global skills reach every bot without a row here).
  `CREATE TABLE bot_skills (
    bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    skill_id INTEGER NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    PRIMARY KEY (bot_id, skill_id)
  )`,
  // Bundled skills already offered to this user, so deleting one keeps it deleted.
  `CREATE TABLE seeded_skills (name TEXT PRIMARY KEY)`,
  // Shared memory: what every bot of this user knows about them (USER.md).
  `CREATE TABLE user_memory (path TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  // Which of the user's local runners a CLI bot runs on; null means the cloud sandbox.
  `ALTER TABLE bots ADD COLUMN runner_id TEXT`,
  // Rooms: chats shared by several bots. Their logs live in each room's RoomAgent.
  `CREATE TABLE rooms (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  // `position` is the speaking order when a message @mentions nobody.
  `CREATE TABLE room_members (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (room_id, bot_id)
  )`,
  // A bot's starter prompts (JSON string[], up to 3): example first messages its empty chat offers.
  `ALTER TABLE bots ADD COLUMN starter_prompts TEXT NOT NULL DEFAULT '[]'`,
  // 'vector' marks the built-in setup bot (one per user); every other bot is 'bot'. Rows created
  // before it was renamed from Karta still say 'karta', and decode to the same kind.
  `ALTER TABLE bots ADD COLUMN kind TEXT NOT NULL DEFAULT 'bot'`,
  // Saved model lists are refetched once: CLI lists now carry effort levels (model[level]).
  `DELETE FROM model_lists`,
  // What the user did with each chat in the inbox: pinned, snoozed until, marked done (epoch ms).
  `CREATE TABLE inbox_threads (
    bot_id INTEGER NOT NULL,
    thread_id INTEGER NOT NULL,
    pinned_at INTEGER,
    snoozed_at INTEGER,
    snoozed_until INTEGER,
    done_at INTEGER,
    PRIMARY KEY (bot_id, thread_id)
  )`,
  // Hub-owned commitments survive chat dismissal and deletion of their responsible bot.
  `CREATE TABLE commitments (
    id TEXT PRIMARY KEY, bot_id INTEGER NOT NULL, updated_at INTEGER NOT NULL, snapshot TEXT NOT NULL
  )`,
  `CREATE TABLE commitment_events (
    seq INTEGER PRIMARY KEY, commitment_id TEXT NOT NULL REFERENCES commitments(id),
    at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
    command_key TEXT NOT NULL UNIQUE, snapshot TEXT NOT NULL
  )`,
  `CREATE INDEX commitment_history ON commitment_events(commitment_id, seq)`,
  // Logical notifications and per-browser delivery attempts are persisted before network I/O.
  `CREATE TABLE notification_events (
    id TEXT PRIMARY KEY, notice TEXT NOT NULL, decision TEXT NOT NULL,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE notification_deliveries (
    event_id TEXT NOT NULL REFERENCES notification_events(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL, PRIMARY KEY(event_id, endpoint)
  )`,
  `CREATE INDEX notification_due ON notification_deliveries(status, next_at)`,
  // Commitment status and waiting-on as real columns, so lists stay bounded by an index.
  `ALTER TABLE commitments ADD COLUMN status TEXT NOT NULL DEFAULT 'open'`,
  `ALTER TABLE commitments ADD COLUMN waiting_on TEXT NOT NULL DEFAULT 'bot'`,
  `UPDATE commitments SET status = json_extract(snapshot, '$.status'),
    waiting_on = json_extract(snapshot, '$.waitingOn')
    WHERE json_valid(snapshot) AND json_extract(snapshot, '$.status') IS NOT NULL
    AND json_extract(snapshot, '$.waitingOn') IS NOT NULL`,
  `CREATE INDEX commitment_by_status ON commitments(status, updated_at)`,
  `CREATE INDEX commitment_by_bot ON commitments(bot_id, status, updated_at)`,
  // What each history snapshot changed (JSON string[] of Commitment fields).
  `ALTER TABLE commitment_events ADD COLUMN changes TEXT NOT NULL DEFAULT '[]'`,
  // Shape version of the stored `notice` JSON; rows of an unknown version are marked invalid.
  `ALTER TABLE notification_events ADD COLUMN version INTEGER NOT NULL DEFAULT 1`,
  `CREATE INDEX notification_created ON notification_events(created_at)`,
  // Bot command results kept apart from the trimmed history, so a replay is recognised forever.
  `CREATE TABLE commitment_commands (
    command_key TEXT PRIMARY KEY, commitment_id TEXT NOT NULL, snapshot TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `INSERT OR IGNORE INTO commitment_commands (command_key, commitment_id, snapshot, created_at)
    SELECT command_key, commitment_id, snapshot, at FROM commitment_events WHERE command_key LIKE 'bot:%'`,
  // Saved browser sign-ins, one per site (registrable domain): its cookies and localStorage as a
  // BrowserProfile JSON, sealed with the user's derived key; AAD is `browser_sites:<site>`.
  `CREATE TABLE browser_sites (
    site TEXT PRIMARY KEY, ciphertext BLOB NOT NULL, iv BLOB NOT NULL,
    saved_by_bot INTEGER NOT NULL, saved_at INTEGER NOT NULL, refreshed_at INTEGER NOT NULL
  )`,
  // Which bots' browser tabs start signed in to a saved site.
  `CREATE TABLE bot_browser_sites (
    bot_id INTEGER NOT NULL, site TEXT NOT NULL, PRIMARY KEY (bot_id, site)
  )`,
  // Desk cards: findings bots post with desk_post (@vex/desk). `sources` and `actions` are
  // JSON arrays; `id` is derived from the posting tool call, so a resent call adds nothing.
  `CREATE TABLE desk_cards (
    id TEXT PRIMARY KEY, bot_id INTEGER NOT NULL, thread_id INTEGER NOT NULL,
    turn_id INTEGER NOT NULL, title TEXT NOT NULL, why TEXT NOT NULL, found TEXT NOT NULL,
    sources TEXT NOT NULL, actions TEXT NOT NULL, status TEXT NOT NULL,
    snooze_until INTEGER, created_at INTEGER NOT NULL, closed_at INTEGER,
    acted_action_id TEXT, acted_turn_id INTEGER
  )`,
  `CREATE INDEX desk_by_status ON desk_cards(status, created_at)`,
  `CREATE INDEX desk_by_bot ON desk_cards(bot_id, created_at)`,
  // Every change to USER.md, for its history and restore (@vex/tools/memory-history).
  MEMORY_REVISIONS_DDL,
  // The user's alert policy (one row): quiet hours as JSON {start, end}, read in `timezone`.
  `CREATE TABLE notification_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1), timezone TEXT NOT NULL, quiet_hours TEXT
  )`,
  // Commitment checks (@vex/commitments/check-store): one row per check, on the commitment
  // revision it started from. A running check is leased (`lease_until`) so a lost one is retried
  // under the same id; at most one runs per commitment.
  `CREATE TABLE commitment_checks (
    id TEXT PRIMARY KEY, commitment_id TEXT NOT NULL, bot_id INTEGER NOT NULL,
    revision INTEGER NOT NULL, state TEXT NOT NULL, started_at INTEGER NOT NULL,
    lease_until INTEGER NOT NULL, finished_at INTEGER, outcome TEXT, note TEXT, evidence TEXT,
    thread_id INTEGER
  )`,
  `CREATE UNIQUE INDEX commitment_check_running ON commitment_checks(commitment_id)
    WHERE state = 'running'`,
  `CREATE INDEX commitment_check_history ON commitment_checks(commitment_id, started_at)`,
  // Installed skills (@vex/skills/skill-fetch): the commit they were reviewed at and the digest
  // of their files; both NULL for skills written or edited here. Their other files (references,
  // scripts) live in skill_files; SKILL.md stays in skills.body.
  `ALTER TABLE skills ADD COLUMN version TEXT`,
  `ALTER TABLE skills ADD COLUMN digest TEXT`,
  `CREATE TABLE skill_files (
    skill_id INTEGER NOT NULL, path TEXT NOT NULL, content TEXT NOT NULL,
    PRIMARY KEY (skill_id, path)
  )`,
  // A cheaper model (same engine) for routines, check-ins, webhooks and checks; NULL: the bot's own.
  `ALTER TABLE bots ADD COLUMN background_model TEXT`,
  // Notifications go to the user's open apps over the hub socket now; Web Push subscriptions are gone.
  `DROP TABLE IF EXISTS push_subs`,
  // 0: background turns (routines, check-ins, webhooks, checks) get none of the bot's MCP tools.
  `ALTER TABLE bots ADD COLUMN background_mcp INTEGER NOT NULL DEFAULT 1`,
  // Sidebar roster: 1 pins a bot to the top of the Bots list.
  `ALTER TABLE bots ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`,
  // 1: the bot sits in the sidebar's "Hidden" row; it still runs, notifies and shows in Inbox.
  `ALTER TABLE bots ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0`,
  // 1: the bot sends no notifications; its Inbox items still show.
  `ALTER TABLE bots ADD COLUMN muted INTEGER NOT NULL DEFAULT 0`,
  // The sidebar section the user filed the bot under; NULL: the main Bots list.
  `ALTER TABLE bots ADD COLUMN section TEXT`,
  // Sign-ins the hub runs itself for native connectors (Gmail, Google Calendar). While
  // a sign-in is pending, the PKCE pieces and its URL are set; once done, the tokens are sealed
  // (AAD `mcp_grants:<server_id>`) and `expires_at` is the access token's expiry in epoch ms.
  `CREATE TABLE mcp_grants (
    server_id TEXT PRIMARY KEY,
    issuer TEXT NOT NULL,
    nonce TEXT,
    code_verifier TEXT,
    started_at INTEGER,
    auth_url TEXT,
    ciphertext BLOB,
    iv BLOB,
    expires_at INTEGER
  )`,
  // Connectors Vex implements itself (Gmail, Google Calendar), shown beside the SDK's MCP
  // servers under the same kind of id.
  `CREATE TABLE native_connectors (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    connector TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  // 1: the user paused the bot; routines, check-ins, webhooks, checks and other bots' tasks are
  // skipped (each logged "The bot was paused."), while chats the user starts still run.
  `ALTER TABLE bots ADD COLUMN paused INTEGER NOT NULL DEFAULT 0`,
  // The bot's fallbacks: a JSON array of {engineId, model}, tried in order when a turn fails on
  // the main engine with a limit, missing credits, a refused sign-in or a provider error.
  `ALTER TABLE bots ADD COLUMN fallbacks TEXT NOT NULL DEFAULT '[]'`,
  // Engines a turn recently failed on, skipped by every bot's fallback until `until`
  // (@vex/chat/engine-fallback-store). `provider` failures hold for `model` only.
  `CREATE TABLE engine_failures (
    engine_id TEXT NOT NULL, model TEXT NOT NULL, reason TEXT NOT NULL,
    at INTEGER NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (engine_id, model)
  )`,
  // Projects (@vex/projects/project-store): a folder on one of the user's runners that CLI
  // bots work in. `path` is absolute on that runner; `default_branch` is the branch checked out
  // when it was added (NULL: not a git repository).
  `CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    runner_id TEXT NOT NULL,
    path TEXT NOT NULL,
    default_branch TEXT,
    setup_command TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (runner_id, path)
  )`,
  // A project's settings: what its worktree branches start with, and who may work in it (JSON
  // arrays of bot ids and engine ids; NULL lets every CLI bot on its runner in).
  `ALTER TABLE projects ADD COLUMN branch_prefix TEXT NOT NULL DEFAULT 'kriya/'`,
  `ALTER TABLE projects ADD COLUMN bot_ids TEXT`,
  `ALTER TABLE projects ADD COLUMN engine_ids TEXT`,
  // A project's team is explicit (@vex/projects/project-team): `bot_ids` lists every bot
  // that works there. NULL ("every CLI bot on the runner") becomes the Codex and Claude Code bots
  // on the project's runner now; an explicit list keeps its bots. The engine list folds in: a
  // bot whose engine the project kept out is left out, and the column goes.
  `UPDATE projects SET bot_ids = (
    SELECT json_group_array(id) FROM (
      SELECT bots.id AS id FROM bots
      WHERE bots.kind = 'bot'
        AND bots.engine_id IN ('codex', 'claude-code')
        AND (
          (projects.bot_ids IS NULL AND bots.runner_id = projects.runner_id)
          OR bots.id IN (SELECT value FROM json_each(projects.bot_ids))
        )
        AND (
          projects.engine_ids IS NULL
          OR bots.engine_id IN (SELECT value FROM json_each(projects.engine_ids))
        )
      ORDER BY bots.id
    )
  )`,
  `ALTER TABLE projects DROP COLUMN engine_ids`,
  // 1: the bot only runs where `runner_id` says (the cloud when NULL): its chats cannot move
  // elsewhere and it cannot join projects on other computers. 0: `runner_id` is only where new
  // chats start (@vex/projects/bot-place).
  `ALTER TABLE bots ADD COLUMN runs_only INTEGER NOT NULL DEFAULT 0`,
  // Which bot's chat follows each pull request, issue or branch (`linkKeys` in
  // @vex/chat/chat-links), so a webhook event wakes that chat whichever bot got it. An index
  // only: each BotAgent's `chat_links` is the truth and rewrites its chat's keys.
  `CREATE TABLE chat_link_keys (
    key TEXT NOT NULL,
    bot_id INTEGER NOT NULL,
    thread_id INTEGER NOT NULL,
    PRIMARY KEY (key, bot_id, thread_id)
  )`,
  `CREATE INDEX chat_link_keys_chat ON chat_link_keys (bot_id, thread_id)`,
  `CREATE TABLE bot_legacy_orbs (
    bot_id INTEGER PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
    avatar TEXT NOT NULL,
    source TEXT NOT NULL
  )`,
  // Daily cap on platform-funded Jev avatar previews, keyed by UTC date (YYYY-MM-DD).
  `CREATE TABLE jev_preview_usage (day TEXT PRIMARY KEY, count INTEGER NOT NULL)`,
  // Conversational standing permissions (team-wide by default, or scoped to one bot). The pattern
  // columns are the structured matcher a Never rule needs to block without a model call.
  `CREATE TABLE standing_permissions (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('team', 'bot')),
    bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE,
    effect TEXT NOT NULL CHECK (effect IN ('allow', 'deny')),
    policy TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    tool_pattern TEXT,
    target_glob TEXT,
    source TEXT NOT NULL CHECK (source IN ('conversation', 'settings')),
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX standing_permissions_scope ON standing_permissions (scope, bot_id, enabled)`,
  // The one endpoint a user brings themselves. Sealed with the user's derived key under the AAD
  // `custom_provider`, beside the URL and model its key belongs to.
  `CREATE TABLE custom_provider (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    base_url TEXT NOT NULL,
    model TEXT NOT NULL,
    ciphertext BLOB NOT NULL,
    iv BLOB NOT NULL,
    last4 TEXT NOT NULL,
    added_at INTEGER NOT NULL
  )`,
  // Whether the rule's words were bound when it was saved. Rows written before binding existed
  // carry 0: the reviewers read their prose, and the matcher stages ignore them.
  `ALTER TABLE standing_permissions ADD COLUMN bound INTEGER NOT NULL DEFAULT 0`,
  // Drop results fetched before custom discovery was tied to a credential revision.
  `DELETE FROM model_lists WHERE engine_id = 'custom'`,
  // Every target a standing rule names, as a JSON array of globs, so a rule naming several
  // addresses guards all of them. A row written before this column keeps its one target in
  // `target_glob`, which the reader still takes when this is NULL.
  `ALTER TABLE standing_permissions ADD COLUMN target_globs TEXT`,
  // Composio plugins: one session per user, kept so a turn reuses it instead of creating another.
  // `server_id` is the stable id that bot opt-ins use across MCP reconnects.
  `CREATE TABLE composio_sessions (
    user_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    mcp_url TEXT NOT NULL,
    server_id TEXT,
    created_at INTEGER NOT NULL
  )`,
  // Connect Links this user started, so a toolkit row can say its sign-in is under way.
  `CREATE TABLE composio_links (
    toolkit TEXT PRIMARY KEY,
    connected_account_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `ALTER TABLE composio_links ADD COLUMN surface TEXT`,
  `CREATE TABLE web_push_subscriptions (
    id TEXT PRIMARY KEY, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL,
    auth TEXT NOT NULL, session_hash TEXT NOT NULL, updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE attachment_leases (
    token TEXT NOT NULL, attachment_id TEXT NOT NULL,
    PRIMARY KEY (token, attachment_id)
  )`,
  `CREATE INDEX attachment_leases_by_id ON attachment_leases (attachment_id)`,
  `CREATE TABLE attachment_deletions (attachment_id TEXT PRIMARY KEY)`,
  `CREATE TABLE attachment_generation (id INTEGER PRIMARY KEY CHECK (id = 1), value INTEGER NOT NULL)`,
  `INSERT INTO attachment_generation (id, value) VALUES (1, 0)`,
  // The highest bot and room id ever handed out. `INTEGER PRIMARY KEY` reuses a deleted row's id,
  // and commitments, BotAgent room chats and agent names outlive the row, so a new bot or room
  // takes `last_id + 1` (`NEXT_BOT_ID`, `NEXT_ROOM_ID`) instead. The bot mark is seeded from
  // every table that can still name a deleted bot; room members cascade with their room.
  `CREATE TABLE id_high_water (
    entity TEXT PRIMARY KEY CHECK (entity IN ('bot', 'room')),
    last_id INTEGER NOT NULL
  )`,
  // Workerd limits compound SELECTs, so compare the table maxima as scalar values.
  `INSERT INTO id_high_water (entity, last_id) VALUES
    ('bot', MAX(
      (SELECT IFNULL(MAX(id), 0) FROM bots),
      (SELECT IFNULL(MAX(bot_id), 0) FROM commitments),
      (SELECT IFNULL(MAX(bot_id), 0) FROM commitment_checks),
      (SELECT IFNULL(MAX(bot_id), 0) FROM desk_cards),
      (SELECT IFNULL(MAX(bot_id), 0) FROM chat_link_keys),
      (SELECT IFNULL(MAX(bot_id), 0) FROM inbox_threads),
      (SELECT IFNULL(MAX(bot_id), 0) FROM bot_browser_sites)
    )),
    ('room', (SELECT IFNULL(MAX(id), 0) FROM rooms))`,
  // An insert that would take an id at or below the mark (an implicit id after the newest row was
  // deleted, or an explicit old one) fails instead of reusing it.
  `CREATE TRIGGER bots_fresh_id BEFORE INSERT ON bots
    WHEN NEW.id IS NULL OR NEW.id <= (SELECT last_id FROM id_high_water WHERE entity = 'bot')
    BEGIN SELECT RAISE(ABORT, 'Bot ids are never reused'); END`,
  `CREATE TRIGGER bots_high_water AFTER INSERT ON bots
    BEGIN UPDATE id_high_water SET last_id = MAX(last_id, NEW.id) WHERE entity = 'bot'; END`,
  `CREATE TRIGGER rooms_fresh_id BEFORE INSERT ON rooms
    WHEN NEW.id IS NULL OR NEW.id <= (SELECT last_id FROM id_high_water WHERE entity = 'room')
    BEGIN SELECT RAISE(ABORT, 'Room ids are never reused'); END`,
  `CREATE TRIGGER rooms_high_water AFTER INSERT ON rooms
    BEGIN UPDATE id_high_water SET last_id = MAX(last_id, NEW.id) WHERE entity = 'room'; END`,
  // External GitHub grants outlive the project. An old grant must never name a new project.
  `CREATE TABLE project_id_high_water (last_id INTEGER NOT NULL)`,
  `INSERT INTO project_id_high_water (last_id) SELECT IFNULL(MAX(id), 0) FROM projects`,
  `CREATE TRIGGER projects_fresh_id BEFORE INSERT ON projects
    WHEN NEW.id IS NULL OR NEW.id <= (SELECT last_id FROM project_id_high_water)
    BEGIN SELECT RAISE(ABORT, 'Project ids are never reused'); END`,
  `CREATE TRIGGER projects_high_water AFTER INSERT ON projects
    BEGIN UPDATE project_id_high_water SET last_id = MAX(last_id, NEW.id); END`,
  `CREATE TABLE codex_login_fence (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL,
    accepted_attempt TEXT
  )`,
  `INSERT INTO codex_login_fence (id, revision) VALUES (1, 0)`,
  `CREATE TABLE connector_credit_calls (
    id TEXT PRIMARY KEY,
    month TEXT NOT NULL,
    microdollars INTEGER NOT NULL CHECK (microdollars >= 0),
    reserved_microdollars INTEGER NOT NULL CHECK (reserved_microdollars > 0),
    provider_call_id TEXT
  )`,
  `CREATE INDEX connector_credit_by_month ON connector_credit_calls (month)`,
  `CREATE INDEX connector_credit_exceeded ON connector_credit_calls (id)
    WHERE microdollars > reserved_microdollars`,
]

/** SQL for a new bot's id: one past every bot id ever handed out, so a deleted bot's never returns. */
export const NEXT_BOT_ID = "(SELECT last_id + 1 FROM id_high_water WHERE entity = 'bot')"

/** SQL for a new room's id: one past every room id ever handed out, so a deleted room's never returns. */
export const NEXT_ROOM_ID = "(SELECT last_id + 1 FROM id_high_water WHERE entity = 'room')"

/** A project never inherits a deleted project's identity or external grants. */
export const NEXT_PROJECT_ID = "(SELECT last_id + 1 FROM project_id_high_water)"

export const BotRow = z.object({
  id: z.int().positive(),
  name: z.string(),
  role: z.string(),
  engine_id: z.string(),
  model: z.string(),
  created_at: z.int(),
  avatar: z.string(),
  runner_id: z.string().nullable().default(null),
  starter_prompts: z.string().default("[]"),
  kind: z.string().default("bot"),
  background_model: z.string().nullable().default(null),
  background_mcp: z.int().default(1),
  pinned: z.int().default(0),
  hidden: z.int().default(0),
  muted: z.int().default(0),
  paused: z.int().default(0),
  section: z.string().nullable().default(null),
  fallbacks: z.string().default("[]"),
  runs_only: z.int().default(0),
})

export type BotRow = z.infer<typeof BotRow>

/** One row of `engine_failures`. */
export const EngineFailureRow = z.object({
  engine_id: z.string(),
  model: z.string(),
  reason: EngineFailureReason,
  at: z.int(),
  until: z.int(),
})

export type EngineFailureRow = z.infer<typeof EngineFailureRow>

/** Row → the wire shape the browser sees. */
export function toBot(
  row: BotRow,
  mcpServerIds: readonly string[] = [],
  toolsOff: readonly string[] = [],
  skillIds: readonly number[] = [],
): Bot {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    avatar: row.kind === "vector" || row.kind === "karta" ? VECTOR_ORB : parseBotLook(row.avatar),
    engineId: row.engine_id,
    model: row.model,
    createdAt: row.created_at,
    mcpServerIds: [...mcpServerIds],
    toolsOff: [...toolsOff],
    skillIds: [...skillIds],
    runnerId: row.runner_id,
    runsOnly: row.runs_only !== 0,
    starterPrompts: starterPromptsOf(row.starter_prompts),
    // `karta` is the built-in setup bot's kind from before it was renamed to Vector. Rows written
    // then still carry it, so it decodes to the same thing: every reader downstream asks for
    // "vector" and must not see a user's setup bot as an ordinary one.
    kind: row.kind === "vector" || row.kind === "karta" ? "vector" : "bot",
    backgroundModel: row.background_model,
    backgroundMcp: row.background_mcp !== 0,
    pinned: row.pinned !== 0,
    hidden: row.hidden !== 0,
    muted: row.muted !== 0,
    paused: row.paused !== 0,
    section: row.section,
    fallbacks: fallbacksOf(row.fallbacks),
  }
}

/** The `fallbacks` column read back; entries that do not parse are left out. */
function fallbacksOf(json: string): EngineChoice[] {
  try {
    return z
      .array(z.unknown())
      .catch([])
      .parse(JSON.parse(json))
      .flatMap((entry) => {
        const choice = EngineChoice.safeParse(entry)

        return choice.success ? [choice.data] : []
      })
  } catch {
    return []
  }
}

/** The `starter_prompts` column read back; anything unreadable counts as none. */
function starterPromptsOf(json: string): string[] {
  try {
    return z.array(z.string()).catch([]).parse(JSON.parse(json))
  } catch {
    return []
  }
}

/** One row of `inbox_threads`: the user's pin, snooze and done mark for one chat. */
export const InboxThreadRow = z.object({
  bot_id: z.int().positive(),
  thread_id: z.int().positive(),
  pinned_at: z.int().nullable(),
  snoozed_at: z.int().nullable(),
  snoozed_until: z.int().nullable(),
  done_at: z.int().nullable(),
})

export type InboxThreadRow = z.infer<typeof InboxThreadRow>

/** Row → the inbox state the UserHub applies. */
export function toInboxThreadState(row: InboxThreadRow): InboxThreadState {
  return {
    pinnedAt: row.pinned_at,
    snoozedAt: row.snoozed_at,
    snoozedUntil: row.snoozed_until,
    doneAt: row.done_at,
  }
}

export const RoomRow = z.object({ id: z.int().positive(), name: z.string(), created_at: z.int() })

export type RoomRow = z.infer<typeof RoomRow>

/** One row of `projects`. */
export const ProjectRow = z.object({
  id: z.int().positive(),
  name: z.string(),
  runner_id: z.string(),
  path: z.string(),
  default_branch: z.string().nullable(),
  setup_command: z.string().nullable(),
  // The column is NOT NULL and always written explicitly; this fallback matches the code's default
  // (`DEFAULT_BRANCH_PREFIX`). A project made before the rename keeps its stored `kriya/`.
  branch_prefix: z.string().default("vex/"),
  bot_ids: z.string().nullable().default(null),
  pinned: z.int(),
  archived: z.int(),
  created_at: z.int(),
})

export type ProjectRow = z.infer<typeof ProjectRow>

/** A JSON list column read back with `item`; NULL (or anything unreadable) is null. */
function listOf<T>(json: string | null, item: z.ZodType<T>): T[] | null {
  if (json === null) return null

  try {
    return z.array(item).nullable().catch(null).parse(JSON.parse(json))
  } catch {
    return null
  }
}

/** Row → the project the browser and the BotAgents see. */
export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    runnerId: row.runner_id,
    path: row.path,
    defaultBranch: row.default_branch,
    setupCommand: row.setup_command,
    branchPrefix: row.branch_prefix,
    botIds: listOf(row.bot_ids, z.int().positive()) ?? [],
    pinned: row.pinned !== 0,
    archived: row.archived !== 0,
    createdAt: row.created_at,
  }
}

export const ApiKeyRow = z.object({
  // The enum, so a row naming a provider this build does not know is refused, never defaulted.
  provider: ApiKeyProvider,
  ciphertext: z.instanceof(ArrayBuffer),
  iv: z.instanceof(ArrayBuffer),
  last4: z.string(),
  added_at: z.int(),
})

export type ApiKeyRow = z.infer<typeof ApiKeyRow>

/** One row of `custom_provider`: the user's own endpoint, its key sealed. */
export const CustomProviderRow = z.object({
  base_url: z.string(),
  model: z.string(),
  ciphertext: z.instanceof(ArrayBuffer),
  iv: z.instanceof(ArrayBuffer),
  last4: z.string(),
  added_at: z.int(),
})

export type CustomProviderRow = z.infer<typeof CustomProviderRow>

/** One row of `browser_sites`: a saved sign-in, sealed. */
export const BrowserSiteRow = z.object({
  site: z.string(),
  ciphertext: z.instanceof(ArrayBuffer),
  iv: z.instanceof(ArrayBuffer),
  saved_by_bot: z.int(),
  saved_at: z.int(),
  refreshed_at: z.int(),
})

export type BrowserSiteRow = z.infer<typeof BrowserSiteRow>

/** One row of `desk_cards`; `sources` and `actions` are JSON arrays. */
export const DeskCardRow = z.object({
  id: z.string(),
  bot_id: z.int(),
  thread_id: z.int(),
  turn_id: z.int(),
  title: z.string(),
  why: z.string(),
  found: z.string(),
  sources: z.string(),
  actions: z.string(),
  status: z.string(),
  snooze_until: z.int().nullable(),
  created_at: z.int(),
  closed_at: z.int().nullable(),
  acted_action_id: z.string().nullable(),
  acted_turn_id: z.int().nullable(),
})

export type DeskCardRow = z.infer<typeof DeskCardRow>

export const SkillRow = z.object({
  id: z.int(),
  name: z.string(),
  description: z.string(),
  body: z.string(),
  source: z.string().nullable(),
  global: z.union([z.literal(0), z.literal(1)]),
  created_at: z.int(),
  updated_at: z.int(),
  version: z.string().nullable().default(null),
  digest: z.string().nullable().default(null),
})

export type SkillRow = z.infer<typeof SkillRow>

/** Row (and its files' paths) → the wire shape the browser sees. */
export function toSkill(row: SkillRow, files: readonly string[] = []): Skill {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    body: row.body,
    source: row.source,
    global: row.global === 1,
    updatedAt: row.updated_at,
    version: row.version,
    digest: row.digest,
    files: [...files],
  }
}

/** One row of `commitments`: the current snapshot plus the columns lists filter on. */
export const CommitmentRow = z.object({
  id: z.string(),
  bot_id: z.int().positive(),
  status: Commitment.shape.status,
  waiting_on: Commitment.shape.waitingOn,
  updated_at: z.int(),
  snapshot: z.string(),
})

export type CommitmentRow = z.infer<typeof CommitmentRow>

/** One row of `commitment_events`: a history snapshot, who made it, and which fields changed. */
export const CommitmentEventRow = z.object({
  seq: z.int().positive(),
  commitment_id: z.string(),
  at: z.int(),
  actor: z.string(),
  action: z.string(),
  command_key: z.string(),
  changes: z.string(),
  snapshot: z.string(),
})

export type CommitmentEventRow = z.infer<typeof CommitmentEventRow>

/** One row of `commitment_commands`: a bot tool call's result, kept for replays after history trims. */
export const CommitmentCommandRow = z.object({
  command_key: z.string(),
  commitment_id: z.string(),
  snapshot: z.string(),
  created_at: z.int(),
})

export type CommitmentCommandRow = z.infer<typeof CommitmentCommandRow>

/** One row of `commitment_checks`: a check, its lease while running, and what it found. */
export const CommitmentCheckRow = z.object({
  id: z.string(),
  commitment_id: z.string(),
  bot_id: z.int(),
  revision: z.int(),
  state: z.enum(["running", "finished", "superseded", "skipped"]),
  started_at: z.int(),
  lease_until: z.int(),
  finished_at: z.int().nullable(),
  outcome: z.enum(["unchanged", "progress", "needs_you", "resolved", "failed"]).nullable(),
  note: z.string().nullable(),
  evidence: z.string().nullable(),
  thread_id: z.int().nullable(),
})

export type CommitmentCheckRow = z.infer<typeof CommitmentCheckRow>

/** One row of `standing_permissions`: a plain-English team or bot rule. */
export const StandingPermissionRow = z.object({
  id: z.string(),
  scope: PermissionScope,
  bot_id: z.int().positive().nullable(),
  effect: PermissionEffect,
  policy: z.string(),
  category: ActionCategory,
  tool_pattern: z.string().nullable(),
  target_glob: z.string().nullable(),
  /** JSON array of every target the rule names; NULL on a row written before the column existed. */
  target_globs: z.string().nullable().default(null),
  source: StandingPermissionSource,
  enabled: z.union([z.literal(0), z.literal(1)]),
  bound: z.int().default(0),
  created_at: z.int(),
  updated_at: z.int(),
})

export type StandingPermissionRow = z.infer<typeof StandingPermissionRow>

/** Every target a row names, from the newest column with a row written before it as the fallback. */
export function targetGlobsOf(row: StandingPermissionRow): string[] {
  if (row.target_globs !== null) {
    try {
      const parsed = z.array(z.string().trim().min(1)).safeParse(JSON.parse(row.target_globs))

      if (parsed.success) return parsed.data
    } catch {
      // Older rows still have the original target.
    }
  }

  return legacyStandingTargets(row.policy, row.effect, row.target_glob)
}

/** Converts a SQLite `standing_permissions` row to its camelCase protocol form. */
export function toStandingPermission(row: StandingPermissionRow): StandingPermission {
  return {
    id: row.id,
    scope: row.scope,
    botId: row.bot_id,
    effect: row.effect,
    policy: row.policy,
    category: row.category,
    toolPattern: row.tool_pattern,
    targetGlobs: targetGlobsOf(row),
    source: row.source,
    enabled: row.enabled === 1,
    bound: row.bound === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}
