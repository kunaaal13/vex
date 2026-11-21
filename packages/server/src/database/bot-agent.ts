import {
  ChatLinkKind,
  CiState,
  LinkSource,
  LinkState,
  ReviewState,
} from "@vex/core/chat/links-schema"
import {
  ActionCategory,
  PendingConsentStatus,
  PermissionReviewer,
  PermissionVerdict,
} from "@vex/core/protocol/permissions"
import { WebhookDeliveryOutcome, WebhookPreset } from "@vex/core/triggers/schema"
import { z } from "zod"

import type { Migrations } from "../lib/sqlite/migrations"
import { MEMORY_REVISIONS_DDL } from "./memory-revisions"

/**
 * BotAgent SQLite (one per bot). `events` is the append-only log; `messages` is a projection
 * rebuilt from it. Append-only; see `applyMigrations`.
 */
export const BOT_AGENT_MIGRATIONS: Migrations = [
  `CREATE TABLE threads (
    id INTEGER PRIMARY KEY,
    title TEXT,
    created_at INTEGER NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE turns (
    id INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES threads(id),
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    outcome TEXT CHECK (outcome IN ('done', 'error', 'interrupted'))
  )`,
  `CREATE TABLE events (
    seq INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES threads(id),
    turn_id INTEGER NOT NULL REFERENCES turns(id),
    at INTEGER NOT NULL,
    type TEXT NOT NULL,
    client_id TEXT,
    payload TEXT NOT NULL
  )`,
  `CREATE INDEX events_thread_seq ON events(thread_id, seq)`,
  `CREATE UNIQUE INDEX events_client_id ON events(client_id) WHERE client_id IS NOT NULL`,
  `CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES threads(id),
    turn_id INTEGER NOT NULL REFERENCES turns(id),
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    text TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('streaming', 'done', 'error')),
    first_seq INTEGER NOT NULL,
    last_seq INTEGER NOT NULL
  )`,
  `CREATE INDEX messages_thread ON messages(thread_id, id)`,
  // Projection updates address a message by its first event.
  `CREATE UNIQUE INDEX messages_first_seq ON messages(first_seq)`,
  // Saved tool rules: one mode per action class (`mcp:<server>`, `memory`, …).
  `CREATE TABLE rules (
    action_class TEXT PRIMARY KEY,
    mode TEXT NOT NULL CHECK (mode IN ('allow', 'ask', 'block')),
    updated_at INTEGER NOT NULL
  )`,
  // Projection of approval/answer events.
  `CREATE TABLE cards (
    id TEXT PRIMARY KEY,
    thread_id INTEGER NOT NULL,
    turn_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open', 'allowed', 'denied', 'expired')),
    opened_seq INTEGER NOT NULL,
    closed_seq INTEGER
  )`,
  // The bot's own notes. MEMORY.md is read into every prompt; other paths on demand.
  `CREATE TABLE memory (
    path TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    rev INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // The CLI engine's own session id for a thread (a Codex session), so turns resume it.
  `ALTER TABLE threads ADD COLUMN resume_cursor TEXT`,
  // Where a chat's title came from: 'auto' (first message), 'model' (named after the first reply)
  // or 'user' (renamed). Only an 'auto' title is replaced by a model's.
  `ALTER TABLE threads ADD COLUMN title_source TEXT`,
  // Prompts the bot runs on a schedule, each into its own chat. schedule is a RoutineSchedule (JSON).
  `CREATE TABLE routines (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    schedule TEXT NOT NULL,
    timezone TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    thread_id INTEGER NOT NULL REFERENCES threads(id),
    next_at INTEGER,
    last_run_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  // A routine may watch a page (JSON RoutineWatch): its last text and hash decide whether it changed.
  `ALTER TABLE routines ADD COLUMN watch TEXT`,
  `ALTER TABLE routines ADD COLUMN watch_hash TEXT`,
  `ALTER TABLE routines ADD COLUMN watch_text TEXT`,
  `ALTER TABLE routines ADD COLUMN checked_at INTEGER`,
  // Hash of the instructions (persona, role, memory) a chat's CLI session last received: a CLI
  // keeps a session's first system prompt, so a change is restated in the next message.
  `ALTER TABLE threads ADD COLUMN persona_hash TEXT`,
  // Secret URLs that start a background turn in their own chat. Only the secret's hash is kept.
  `CREATE TABLE webhooks (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    instruction TEXT NOT NULL,
    secret_hash TEXT NOT NULL,
    thread_id INTEGER NOT NULL REFERENCES threads(id),
    created_at INTEGER NOT NULL,
    last_at INTEGER
  )`,
  // Quiet hours (HH:MM on the routine's clock) and check-in mode for routines.
  `ALTER TABLE routines ADD COLUMN quiet_start TEXT`,
  `ALTER TABLE routines ADD COLUMN quiet_end TEXT`,
  `ALTER TABLE routines ADD COLUMN check_in INTEGER NOT NULL DEFAULT 0`,
  // Each room this bot is in answers in one chat of its own ("Room · <name>").
  `CREATE TABLE room_threads (room_id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL)`,
  // Browser screenshots (JPEG), served at /agents/bot-agent/<name>/screenshots/<id>.jpg; the newest 50 kept.
  `CREATE TABLE screenshots (
    id INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL,
    image BLOB NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  // Messages sent while a turn ran; each starts its own turn when the thread is free, lowest position first.
  `CREATE TABLE queued (
    id INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    client_id TEXT NOT NULL UNIQUE,
    position REAL NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  // A CLI plan or API rate limit a chat hit: when it lifts, and whether the bot carries on then.
  `CREATE TABLE usage_limits (
    thread_id INTEGER PRIMARY KEY,
    engine TEXT NOT NULL,
    resets_at INTEGER NOT NULL,
    estimated INTEGER NOT NULL,
    auto_resume INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  )`,
  // Routine hygiene: a condition that ends it, consecutive failures, and why it paused itself.
  `ALTER TABLE routines ADD COLUMN stop_when TEXT`,
  `ALTER TABLE routines ADD COLUMN failures INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE routines ADD COLUMN paused_reason TEXT`,
  // Each routine run's outcome (messaged, quiet, failed, skipped); the newest 20 per routine kept.
  `CREATE TABLE routine_runs (
    id INTEGER PRIMARY KEY,
    routine_id INTEGER NOT NULL,
    at INTEGER NOT NULL,
    outcome TEXT NOT NULL,
    note TEXT
  )`,
  // How far the user has read each chat, for unread replies in the inbox. Existing chats start read.
  `CREATE TABLE thread_seen (thread_id INTEGER PRIMARY KEY, seq INTEGER NOT NULL)`,
  `INSERT INTO thread_seen (thread_id, seq)
    SELECT t.id, COALESCE((SELECT MAX(e.seq) FROM events e WHERE e.thread_id = t.id), 0) FROM threads t`,
  // A user message's attached files: JSON `AttachmentRef[]` (references; the bytes are in R2).
  `ALTER TABLE messages ADD COLUMN attachments TEXT`,
  `ALTER TABLE queued ADD COLUMN attachments TEXT`,
  // A webhook's optional HMAC signing secret. Kept in the clear: checking a signature needs it.
  `ALTER TABLE webhooks ADD COLUMN signing_secret TEXT`,
  // Each webhook's recent deliveries (accepted, duplicate, busy, rejected), for its log and dedupe.
  `CREATE TABLE webhook_deliveries (
    id INTEGER PRIMARY KEY,
    webhook_id INTEGER NOT NULL,
    at INTEGER NOT NULL,
    delivery_key TEXT NOT NULL,
    outcome TEXT NOT NULL,
    reason TEXT
  )`,
  `CREATE INDEX webhook_deliveries_key ON webhook_deliveries (webhook_id, delivery_key)`,
  // A chat opens on its latest turns and pages older ones by turn (`threadWindow`), and an opened
  // tool chip looks up its call within one turn.
  `CREATE INDEX events_thread_turn ON events(thread_id, turn_id)`,
  // Every change to a memory file, for its history and restore (@vex/tools/memory-history).
  MEMORY_REVISIONS_DDL,
  // Commitment checks this bot runs: one chat per commitment, and each check's report by its id.
  `CREATE TABLE commitment_threads (commitment_id TEXT PRIMARY KEY, thread_id INTEGER NOT NULL)`,
  `CREATE TABLE commitment_turns (
    check_id TEXT PRIMARY KEY, commitment_id TEXT NOT NULL, thread_id INTEGER NOT NULL, report TEXT
  )`,
  // Findings the bot already told the user about (mark_reported), so routines never repeat one.
  `CREATE TABLE reported (key TEXT PRIMARY KEY, summary TEXT NOT NULL, at INTEGER NOT NULL)`,
  // When a background reply pushed a notification, for the daily noise cap (routines/run-rules).
  `CREATE TABLE background_pushes (at INTEGER NOT NULL)`,
  // A routine's run that was due while the bot was asleep: 'skip' it or 'run' it once on waking.
  `ALTER TABLE routines ADD COLUMN missed TEXT NOT NULL DEFAULT 'skip'`,
  // A turn's memory writes until it ends: committed when it finishes, dropped when it does not.
  `CREATE TABLE memory_staged (
    turn_id INTEGER NOT NULL,
    path TEXT NOT NULL,
    body TEXT NOT NULL,
    base_rev INTEGER NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (turn_id, path)
  )`,
  // A routine run that hits the usage limit: 'wait' runs it again after the reset, 'skip' does not.
  `ALTER TABLE routines ADD COLUMN on_limit TEXT NOT NULL DEFAULT 'wait'`,
  // A chat copied from another up to a turn ("Branch from here"); one row per request.
  `CREATE TABLE branches (
    request_id TEXT PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES threads(id),
    source_thread_id INTEGER NOT NULL,
    through_turn_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  // Full-text search over memory files (memory_search), kept in step with `memory` by triggers.
  `CREATE VIRTUAL TABLE memory_fts USING fts5(path UNINDEXED, body, tokenize = 'unicode61')`,
  `INSERT INTO memory_fts (path, body) SELECT path, body FROM memory`,
  `CREATE TRIGGER memory_fts_insert AFTER INSERT ON memory BEGIN
    INSERT INTO memory_fts (path, body) VALUES (new.path, new.body);
  END`,
  `CREATE TRIGGER memory_fts_update AFTER UPDATE OF body ON memory BEGIN
    DELETE FROM memory_fts WHERE path = old.path;
    INSERT INTO memory_fts (path, body) VALUES (new.path, new.body);
  END`,
  `CREATE TRIGGER memory_fts_delete AFTER DELETE ON memory BEGIN
    DELETE FROM memory_fts WHERE path = old.path;
  END`,
  // A chat's compaction: the summary of its older messages, through which seq, and failures.
  `CREATE TABLE thread_compaction (
    thread_id INTEGER PRIMARY KEY REFERENCES threads(id),
    summary TEXT,
    through_seq INTEGER NOT NULL DEFAULT 0,
    compacted_tokens INTEGER,
    failures INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL
  )`,
  // Background memory review: turns since the last one, how many ran, the last message seq read.
  `CREATE TABLE memory_review (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    turns_since INTEGER NOT NULL DEFAULT 0,
    reviews INTEGER NOT NULL DEFAULT 0,
    last_seq INTEGER NOT NULL DEFAULT 0,
    at INTEGER
  )`,
  // The client id of a routine run in flight, stored before its turn starts and cleared once the
  // run is logged; a restart that cuts the run off finds its turn by this id and logs it.
  `ALTER TABLE routines ADD COLUMN run_client_id TEXT`,
  // Runs left behind by deleted routines: a new routine reusing the id showed them as its own.
  `DELETE FROM routine_runs WHERE routine_id NOT IN (SELECT id FROM routines)`,
  // Tasks this bot handed others with `message_bot` (asker side). `turn_id` is the asking turn: its
  // tasks come back together. `answering` is the request (in `bot_requests`) the asking turn was
  // itself answering, so that answer waits for these. `relayed_at` is set once the answers went in.
  `CREATE TABLE delegations (
    task_id TEXT PRIMARY KEY,
    thread_id INTEGER NOT NULL,
    turn_id INTEGER NOT NULL,
    to_bot_id INTEGER NOT NULL,
    to_name TEXT NOT NULL,
    hops INTEGER NOT NULL,
    background INTEGER NOT NULL,
    answering TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'answered', 'blocked')),
    answer TEXT,
    files TEXT,
    created_at INTEGER NOT NULL,
    answered_at INTEGER,
    relayed_at INTEGER
  )`,
  `CREATE INDEX delegations_by_turn ON delegations (turn_id)`,
  // Requests other bots sent this one (answerer side), run one at a time in "Bot · <name>".
  // `client_id` is the message of the turn answering it now: the first, or a later one that brought
  // back answers it waited on (`held` until then).
  `CREATE TABLE bot_requests (
    id TEXT PRIMARY KEY,
    from_bot_id INTEGER NOT NULL,
    from_name TEXT NOT NULL,
    task_id TEXT NOT NULL,
    text TEXT NOT NULL,
    attachments TEXT,
    hops INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting'
      CHECK (status IN ('waiting', 'running', 'held', 'done')),
    client_id TEXT,
    created_at INTEGER NOT NULL
  )`,
  // Secrets the user gave this bot (request_secret), sealed with the user's key; context
  // `bot_secrets:<botId>:<name>`. `placement` is a JSON `SecretPlacement`. Never stored open.
  `CREATE TABLE secrets (
    name TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    placement TEXT NOT NULL,
    purpose TEXT NOT NULL,
    ciphertext BLOB NOT NULL,
    iv BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // The deleted composer's approval mode. Nothing reads or writes it; the column stays because
  // a DO's migrations are append-only.
  `ALTER TABLE threads ADD COLUMN approval_mode TEXT NOT NULL DEFAULT 'ask'
    CHECK (approval_mode IN ('ask', 'edits', 'full'))`,
  // Pinned messages across the bot's chats, by the message's first seq; `excerpt` is its text,
  // cut, as the header's list shows it.
  `CREATE TABLE pins (
    seq INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    excerpt TEXT NOT NULL,
    by TEXT NOT NULL CHECK (by IN ('user', 'bot')),
    at INTEGER NOT NULL
  )`,
  // Who said a user-side message the user did not write (`MessageSpeaker`): a second opinion's
  // guest answer or its conclusions.
  `ALTER TABLE messages ADD COLUMN speaker TEXT`,
  // Second opinions in this bot's chats (host side): the guest (`OpinionGuest` JSON, and the engine
  // and model it runs on when not its own), the round and phase, the guest's answer while it waits
  // to be posted, and the seq of the guest's last posted answer (what it has seen through).
  `CREATE TABLE second_opinions (
    id INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL,
    guest TEXT NOT NULL,
    guest_engine TEXT,
    guest_model TEXT,
    question TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN ('guest', 'host', 'waiting', 'closing', 'closed')),
    round INTEGER NOT NULL,
    attempt INTEGER NOT NULL DEFAULT 0,
    failed TEXT,
    reply TEXT,
    seen_seq INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    closed_at INTEGER
  )`,
  `CREATE INDEX second_opinions_open ON second_opinions(thread_id) WHERE phase != 'closed'`,
  // Side chats (`/btw`): a fork of `parent_thread_id` with its context, one row per request.
  // Messages after `forked_seq` are the side chat's own; "Bring back" summarizes those after
  // `brought_back_seq` into a `note` event in the parent chat.
  `CREATE TABLE side_chats (
    thread_id INTEGER PRIMARY KEY REFERENCES threads(id),
    parent_thread_id INTEGER NOT NULL,
    request_id TEXT NOT NULL UNIQUE,
    forked_seq INTEGER NOT NULL,
    brought_back_seq INTEGER,
    created_at INTEGER NOT NULL
  )`,
  // The engine whose CLI session `resume_cursor` is; another engine starts a fresh session with
  // the chat's handoff. NULL (older chats): whichever engine the bot runs on.
  `ALTER TABLE threads ADD COLUMN resume_engine TEXT`,
  // A chat's project (UserHub `projects.id`), set before its first message and fixed after;
  // NULL works in the bot's own folder. `environment` is 'checkout' (the project folder) or
  // 'worktree' (a git worktree of its own at `worktree_path` on `branch`).
  `ALTER TABLE threads ADD COLUMN project_id INTEGER`,
  `ALTER TABLE threads ADD COLUMN environment TEXT
    CHECK (environment IS NULL OR environment IN ('checkout', 'worktree'))`,
  `ALTER TABLE threads ADD COLUMN worktree_path TEXT`,
  `ALTER TABLE threads ADD COLUMN branch TEXT`,
  // Where a CLI chat's turns run when the chat says so itself, set before its first message and
  // fixed after: 'cloud' (the sandbox) or 'runner:<runnerId>'. NULL runs where the bot runs.
  `ALTER TABLE threads ADD COLUMN runs_on TEXT
    CHECK (runs_on IS NULL OR runs_on = 'cloud' OR runs_on LIKE 'runner:_%')`,
  // A webhook's sender (`WebhookPreset`): its signature scheme and where its event type is read.
  `ALTER TABLE webhooks ADD COLUMN preset TEXT NOT NULL DEFAULT 'custom'
    CHECK (preset IN ('custom', 'github', 'linear', 'stripe'))`,
  // Its filters, JSON `WebhookFilters`; NULL lets every delivery through.
  `ALTER TABLE webhooks ADD COLUMN filters TEXT`,
  // Keys of deliveries a webhook took, for dedupe: a sender's id for 7 days, a body hash for an
  // hour (`dedupeSince`), whatever the log keeps. Seeded from the accepted rows of the log.
  `CREATE TABLE webhook_receipts (
    webhook_id INTEGER NOT NULL,
    delivery_key TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (webhook_id, delivery_key)
  )`,
  `INSERT OR REPLACE INTO webhook_receipts (webhook_id, delivery_key, at)
    SELECT webhook_id, delivery_key, MAX(at) FROM webhook_deliveries
      WHERE outcome = 'accepted' GROUP BY webhook_id, delivery_key`,
  // The pull request or issue a chat follows (@vex/chat/chat-link-store): `ref` is
  // `owner/repo#12` or `ENG-123`; `state`, `ci` (about the head commit `ci_sha`) and `review` are
  // its health from the sender's events; `source` says whether the user linked it or the chat's
  // branch had an open pull request. `auto_fix` asks the bot to fix a failed CI run, at most
  // `fix_attempts` times in a row; `woke_sha` is the head commit whose failure last woke the chat.
  `CREATE TABLE chat_links (
    thread_id INTEGER PRIMARY KEY REFERENCES threads(id),
    kind TEXT NOT NULL CHECK (kind IN ('github_pr', 'github_issue', 'linear_issue')),
    ref TEXT NOT NULL,
    url TEXT NOT NULL,
    branch TEXT,
    title TEXT,
    state TEXT NOT NULL DEFAULT 'open'
      CHECK (state IN ('open', 'draft', 'merged', 'closed', 'done')),
    ci TEXT CHECK (ci IS NULL OR ci IN ('pending', 'passing', 'failing')),
    ci_sha TEXT,
    review TEXT CHECK (review IS NULL OR review IN ('approved', 'changes_requested', 'commented')),
    source TEXT NOT NULL CHECK (source IN ('user', 'branch')),
    auto_fix INTEGER NOT NULL DEFAULT 0,
    fix_attempts INTEGER NOT NULL DEFAULT 0,
    woke_sha TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // When an event woke a linked chat, for the hourly cap; rows older than a day are dropped.
  `CREATE TABLE chat_link_wakes (thread_id INTEGER NOT NULL, at INTEGER NOT NULL)`,
  // Proposal-bound conversational consents (`args_hash` binds confirmation to exact call details).
  `CREATE TABLE pending_consents (
    id TEXT PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES threads(id),
    turn_id INTEGER NOT NULL,
    tool_name TEXT NOT NULL,
    action_class TEXT NOT NULL,
    category TEXT NOT NULL,
    summary TEXT NOT NULL,
    detail TEXT NOT NULL,
    args_hash TEXT NOT NULL,
    args_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'consumed', 'rejected', 'expired')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    settled_at INTEGER
  )`,
  `CREATE INDEX pending_consents_thread ON pending_consents (thread_id, status, created_at)`,
  // Plain-English permission evaluation history for transparency and debugging.
  `CREATE TABLE permission_audits (
    id TEXT PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES threads(id),
    turn_id INTEGER NOT NULL,
    tool_name TEXT NOT NULL,
    category TEXT NOT NULL,
    summary TEXT NOT NULL,
    verdict TEXT NOT NULL CHECK (verdict IN ('allow', 'ask', 'deny_with_alternative', 'hard_block')),
    reason TEXT NOT NULL,
    reviewer TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX permission_audits_thread ON permission_audits (thread_id, created_at)`,
  // Consents saved before a grant covered the executor's own fields carry a hash no new proposal
  // matches, so retrying would leave a second open row and block the conversation's approval.
  `UPDATE pending_consents SET status = 'expired', settled_at = 0
    WHERE status IN ('pending', 'approved')`,
  // What allowed each verdict, so a person reading the history sees a rule or their own words
  // rather than "a model thought it was fine".
  `ALTER TABLE permission_audits ADD COLUMN basis TEXT`,
  // A standing allow a reply proposed, waiting for the owner to accept it. Appended after every
  // earlier entry: a migration is its position in this list, so inserting above would re-run
  // another version on an object that already applied it.
  `CREATE TABLE pending_rule_proposals (
    id TEXT PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES threads(id),
    bot_id INTEGER NOT NULL,
    draft TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'expired')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    settled_at INTEGER
  )`,
  `CREATE INDEX pending_rule_proposals_thread
     ON pending_rule_proposals (thread_id, status, created_at)`,
  // Which turn asked, so only a reply to the message that asked can accept the proposal.
  `ALTER TABLE pending_rule_proposals ADD COLUMN turn_id INTEGER NOT NULL DEFAULT 0`,
  // The exact assistant message that displayed each pending ask, so a bare yes settles the request
  // the person was looking at and never one that a later message put on screen.
  `ALTER TABLE pending_consents ADD COLUMN displayed_seq INTEGER`,
  `ALTER TABLE pending_rule_proposals ADD COLUMN displayed_seq INTEGER`,
  // Store the newest event time in each chat. An empty chat falls back to its start time on read.
  `ALTER TABLE threads ADD COLUMN last_at INTEGER`,
  `UPDATE threads SET last_at = (SELECT MAX(at) FROM events e WHERE e.thread_id = threads.id)`,
  // The reply still streaming in a turn is looked up on every logged delta (`appendEvent`); partial,
  // so it holds one row per running turn instead of every message the bot ever wrote.
  `CREATE INDEX messages_streaming ON messages(turn_id) WHERE status = 'streaming'`,
  // The trigger also covers older Workers, which insert events without writing this column.
  `CREATE TRIGGER threads_last_at_after_event AFTER INSERT ON events BEGIN
    UPDATE threads SET last_at = NEW.at
      WHERE id = NEW.thread_id AND (last_at IS NULL OR last_at < NEW.at);
  END`,
  `CREATE TABLE link_delivery_targets (
    delivery_key TEXT PRIMARY KEY, at INTEGER NOT NULL, targets TEXT NOT NULL
  )`,
  `CREATE TABLE link_delivery_receipts (
    thread_id INTEGER NOT NULL, delivery_key TEXT NOT NULL, at INTEGER NOT NULL,
    result TEXT NOT NULL, PRIMARY KEY (thread_id, delivery_key)
  )`,
  `ALTER TABLE routines ADD COLUMN limit_retry_token TEXT`,
  // Who put a user message in the chat (`MessageOrigin`), so the permission gate trusts only the
  // person's own words. Null on rows written before it was recorded.
  `ALTER TABLE messages ADD COLUMN origin TEXT`,
  `ALTER TABLE queued ADD COLUMN origin TEXT`,
  // A settled request's answer (JSON) until the asking bot has it, so a failed handover is retried.
  `ALTER TABLE bot_requests ADD COLUMN answer TEXT`,
  `ALTER TABLE bot_requests ADD COLUMN delivered_at INTEGER`,
  // Webhook deliveries accepted while their chat was answering, run in order once it is free.
  `CREATE TABLE webhook_backlog (
    client_id TEXT PRIMARY KEY,
    webhook_id INTEGER NOT NULL,
    thread_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  // Written before dispatch; an uncertain receipt must not replay after a BotAgent restart.
  `ALTER TABLE queued ADD COLUMN steer_held INTEGER NOT NULL DEFAULT 0`,
  // Bounded retry state for the canonical terminal answer receipt.
  `ALTER TABLE bot_requests ADD COLUMN answer_attempts INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE bot_requests ADD COLUMN answer_due_at INTEGER`,
  // Bind the first question to its side-chat receipt; older forks have no fingerprint.
  `ALTER TABLE side_chats ADD COLUMN question_hash TEXT`,
]

/** A side chat's row (`side_chats`). */
export const SideChatRow = z.object({
  thread_id: z.int().positive(),
  parent_thread_id: z.int().positive(),
  request_id: z.string(),
  question_hash: z.string().nullable(),
  forked_seq: z.int().nonnegative(),
  brought_back_seq: z.int().nullable(),
  created_at: z.int(),
})

export type SideChatRow = z.infer<typeof SideChatRow>

export const ThreadRow = z.object({
  id: z.int().positive(),
  title: z.string().nullable(),
  created_at: z.int(),
  archived: z.union([z.literal(0), z.literal(1)]),
  resume_cursor: z.string().nullable().default(null),
})

export type ThreadRow = z.infer<typeof ThreadRow>

export const TURN_OUTCOMES = ["done", "error", "interrupted"] as const

export const TurnRow = z.object({
  id: z.int().positive(),
  thread_id: z.int().positive(),
  started_at: z.int(),
  ended_at: z.int().nullable(),
  outcome: z.enum(TURN_OUTCOMES).nullable(),
})

export type TurnRow = z.infer<typeof TurnRow>

/** `payload` is the JSON of a `LogEvent` from `@vex/protocol/event-log`; `client_id` is set on `user_msg` only. */
export const EventRow = z.object({
  seq: z.int().positive(),
  thread_id: z.int().positive(),
  turn_id: z.int().positive(),
  at: z.int(),
  type: z.string(),
  client_id: z.string().nullable(),
  payload: z.string(),
})

export type EventRow = z.infer<typeof EventRow>

export const MessageRow = z.object({
  id: z.int().positive(),
  thread_id: z.int().positive(),
  turn_id: z.int().positive(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  status: z.enum(["streaming", "done", "error"]),
  first_seq: z.int().positive(),
  last_seq: z.int().positive(),
  /** JSON `AttachmentRef[]` on user messages with files; null otherwise. */
  attachments: z.string().nullable().default(null),
  /** JSON `MessageSpeaker` on a second opinion's guest answer or conclusions; null otherwise. */
  speaker: z.string().nullable().default(null),
  /** `MessageOrigin` of a user message; null on assistant messages and older rows. */
  origin: z.string().nullable().default(null),
})

export type MessageRow = z.infer<typeof MessageRow>

export const CardRow = z.object({
  id: z.string(),
  thread_id: z.int().positive(),
  turn_id: z.int().positive(),
  action: z.string(),
  detail: z.string(),
  state: z.enum(["open", "allowed", "denied", "expired"]),
  opened_seq: z.int().positive(),
  closed_seq: z.int().positive().nullable(),
})

export type CardRow = z.infer<typeof CardRow>

export const MemoryRow = z.object({
  path: z.string(),
  body: z.string(),
  rev: z.int().positive(),
  updated_at: z.int(),
})

export type MemoryRow = z.infer<typeof MemoryRow>

export const RoutineRow = z.object({
  id: z.int(),
  name: z.string(),
  prompt: z.string(),
  schedule: z.string(),
  timezone: z.string(),
  paused: z.union([z.literal(0), z.literal(1)]),
  thread_id: z.int(),
  next_at: z.int().nullable(),
  last_run_at: z.int().nullable(),
  created_at: z.int(),
  watch: z.string().nullable().default(null),
  watch_hash: z.string().nullable().default(null),
  watch_text: z.string().nullable().default(null),
  checked_at: z.int().nullable().default(null),
  quiet_start: z.string().nullable().default(null),
  quiet_end: z.string().nullable().default(null),
  check_in: z.union([z.literal(0), z.literal(1)]).default(0),
  stop_when: z.string().nullable().default(null),
  failures: z.int().default(0),
  paused_reason: z.string().nullable().default(null),
  missed: z.enum(["skip", "run"]).default("skip"),
  on_limit: z.enum(["wait", "skip"]).default("wait"),
  run_client_id: z.string().nullable().default(null),
  limit_retry_token: z.string().nullable().default(null),
})

export type RoutineRow = z.infer<typeof RoutineRow>

export const WebhookRow = z.object({
  id: z.int(),
  name: z.string(),
  instruction: z.string(),
  secret_hash: z.string(),
  thread_id: z.int(),
  created_at: z.int(),
  last_at: z.int().nullable(),
  signing_secret: z.string().nullable().default(null),
  preset: WebhookPreset.default("custom"),
  /** JSON `WebhookFilters`; null lets every delivery through. */
  filters: z.string().nullable().default(null),
})

export type WebhookRow = z.infer<typeof WebhookRow>

/** A chat's linked pull request or issue (`chat_links`). */
export const ChatLinkRow = z.object({
  thread_id: z.int().positive(),
  kind: ChatLinkKind,
  ref: z.string(),
  url: z.string(),
  branch: z.string().nullable(),
  title: z.string().nullable(),
  state: LinkState,
  ci: CiState.nullable(),
  ci_sha: z.string().nullable(),
  review: ReviewState.nullable(),
  source: LinkSource,
  auto_fix: z.union([z.literal(0), z.literal(1)]),
  fix_attempts: z.int().nonnegative(),
  woke_sha: z.string().nullable(),
  created_at: z.int(),
  updated_at: z.int(),
})

export type ChatLinkRow = z.infer<typeof ChatLinkRow>

/** One row of a webhook's delivery log; `delivery_key` is the sender's id or the body's hash. */
export const WebhookDeliveryRow = z.object({
  id: z.int(),
  webhook_id: z.int(),
  at: z.int(),
  delivery_key: z.string(),
  outcome: WebhookDeliveryOutcome,
  reason: z.string().nullable(),
})

export type WebhookDeliveryRow = z.infer<typeof WebhookDeliveryRow>

/** A task this bot handed another with `message_bot`; `files` is JSON `AttachmentRef[]`. */
export const DelegationRow = z.object({
  task_id: z.string(),
  thread_id: z.int(),
  turn_id: z.int(),
  to_bot_id: z.int(),
  to_name: z.string(),
  hops: z.int(),
  background: z.union([z.literal(0), z.literal(1)]),
  answering: z.string().nullable(),
  status: z.enum(["pending", "answered", "blocked"]),
  answer: z.string().nullable(),
  files: z.string().nullable(),
  created_at: z.int(),
  answered_at: z.int().nullable(),
  relayed_at: z.int().nullable(),
})

export type DelegationRow = z.infer<typeof DelegationRow>

/** A request another bot sent this one; `attachments` is JSON `AttachmentRef[]`. */
export const BotRequestRow = z.object({
  id: z.string(),
  from_bot_id: z.int(),
  from_name: z.string(),
  task_id: z.string(),
  text: z.string(),
  attachments: z.string().nullable(),
  hops: z.int(),
  status: z.enum(["waiting", "running", "held", "done"]),
  client_id: z.string().nullable(),
  created_at: z.int(),
  /** The settled answer (JSON) kept until the asking bot has it; null before and on older rows. */
  answer: z.string().nullable().default(null),
  delivered_at: z.int().nullable().default(null),
  answer_attempts: z.int().nonnegative().default(0),
  answer_due_at: z.int().nullable().default(null),
})

export type BotRequestRow = z.infer<typeof BotRequestRow>

/** One stored secret, sealed (`@vex/vault/sealing`); writes go through `ctx.storage.sql.exec`. */
export const SecretRow = z.object({
  name: z.string(),
  origin: z.string(),
  /** JSON `SecretPlacement` (`@vex/protocol/secrets`). */
  placement: z.string(),
  purpose: z.string(),
  ciphertext: z.instanceof(ArrayBuffer),
  iv: z.instanceof(ArrayBuffer),
  created_at: z.int(),
  updated_at: z.int(),
})

export type SecretRow = z.infer<typeof SecretRow>

/** One pinned message (`pins`), keyed by the message's first seq. */
export const PinRow = z.object({
  seq: z.int().positive(),
  thread_id: z.int().positive(),
  role: z.enum(["user", "assistant"]),
  excerpt: z.string(),
  by: z.enum(["user", "bot"]),
  at: z.int(),
})

export type PinRow = z.infer<typeof PinRow>

/** One second opinion in a chat (`second_opinions`); `guest` is `OpinionGuest` JSON. */
export const SecondOpinionRow = z.object({
  id: z.int().positive(),
  thread_id: z.int().positive(),
  guest: z.string(),
  guest_engine: z.string().nullable(),
  guest_model: z.string().nullable(),
  question: z.string(),
  phase: z.enum(["guest", "host", "waiting", "closing", "closed"]),
  round: z.int().positive(),
  attempt: z.int().nonnegative(),
  failed: z.string().nullable(),
  reply: z.string().nullable(),
  seen_seq: z.int().nonnegative(),
  created_at: z.int(),
  closed_at: z.int().nullable(),
})

export type SecondOpinionRow = z.infer<typeof SecondOpinionRow>

/** One row of `pending_consents`: a proposed action waiting for conversational confirmation. */
export const PendingConsentRow = z.object({
  id: z.string(),
  thread_id: z.int().positive(),
  turn_id: z.int().positive(),
  tool_name: z.string(),
  action_class: z.string(),
  category: ActionCategory,
  summary: z.string(),
  detail: z.string(),
  args_hash: z.string(),
  args_json: z.string(),
  status: PendingConsentStatus,
  created_at: z.int(),
  expires_at: z.int(),
  settled_at: z.int().nullable(),
  displayed_seq: z.int().positive().nullable().default(null),
})

export type PendingConsentRow = z.infer<typeof PendingConsentRow>

/** One row of `pending_rule_proposals`: a standing allow waiting for the owner to accept it. */
export const PendingRuleProposalRow = z.object({
  id: z.string(),
  thread_id: z.int().positive(),
  turn_id: z.int(),
  bot_id: z.int().positive(),
  draft: z.string(),
  status: z.enum(["pending", "accepted", "declined", "expired"]),
  created_at: z.int(),
  expires_at: z.int(),
  settled_at: z.int().nullable(),
  displayed_seq: z.int().positive().nullable().default(null),
})

export type PendingRuleProposalRow = z.infer<typeof PendingRuleProposalRow>

/** One row of `permission_audits`: why a tool or CLI action was allowed, asked, or blocked. */
export const PermissionAuditRow = z.object({
  id: z.string(),
  thread_id: z.int().positive(),
  turn_id: z.int().positive(),
  tool_name: z.string(),
  category: ActionCategory,
  summary: z.string(),
  verdict: PermissionVerdict,
  reason: z.string(),
  reviewer: PermissionReviewer,
  basis: z.string().nullable(),
  created_at: z.int(),
})

export type PermissionAuditRow = z.infer<typeof PermissionAuditRow>
