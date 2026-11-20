import type { Migrations } from "../lib/sqlite/migrations"

/**
 * RoomAgent SQLite (one per room). The first two entries are `IF NOT EXISTS` because rooms
 * created before this list existed already have those tables. Append-only; see `applyMigrations`.
 */
export const ROOM_AGENT_MIGRATIONS: Migrations = [
  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    bot_id INTEGER,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    at INTEGER NOT NULL,
    failed INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS client_ids (client_id TEXT PRIMARY KEY)`,
  // JSON AttachmentRef[] for user messages with files; the bytes live in R2.
  `ALTER TABLE messages ADD COLUMN attachments TEXT`,
  // Unused since views moved into the log itself (it held R2 page references).
  `ALTER TABLE messages ADD COLUMN pages TEXT`,
  // JSON HtmlView[] for bot replies that rendered views (`render_html`).
  `ALTER TABLE messages ADD COLUMN views TEXT`,
  // A member's last answer, where its next turn's context starts (`memberContext`).
  `CREATE INDEX messages_by_bot ON messages (bot_id, failed, id)`,
  // The few messages with files, which the upload sweep reads (`roomAttachmentIds`).
  `CREATE INDEX messages_with_attachments ON messages (id) WHERE attachments IS NOT NULL`,
]
