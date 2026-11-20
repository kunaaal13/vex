import { HtmlView } from "@vex/core/attachments/html-view-schema"
import { type AttachmentRef, AttachmentRefs } from "@vex/core/attachments/schema"
import { FIRST_CONTEXT, unseenBy } from "@vex/core/rooms/room-turns"
import type { RoomMessage } from "@vex/core/rooms/schema"
import { z } from "zod"

/** One row of a RoomAgent's `messages`. */
export const RoomMessageRow = z.object({
  id: z.int().positive(),
  bot_id: z.int().positive().nullable(),
  name: z.string(),
  text: z.string(),
  at: z.int(),
  failed: z.union([z.literal(0), z.literal(1)]),
  attachments: z.string().nullable(),
  views: z.string().nullable(),
})

export type RoomMessageRow = z.infer<typeof RoomMessageRow>

/** A `messages.attachments` cell → its refs (none when empty or unreadable). */
function storedRefs(cell: string | null): AttachmentRef[] {
  if (!cell) return []

  return AttachmentRefs.safeParse(JSON.parse(cell)).data ?? []
}

/** A `messages.views` cell → its views (none when empty or unreadable). */
function storedViews(cell: string | null): HtmlView[] {
  if (!cell) return []

  return HtmlView.array().safeParse(JSON.parse(cell)).data ?? []
}

/** A `messages` row → the wire shape room pages and member turns read. */
export function toRoomMessage(row: RoomMessageRow): RoomMessage {
  return {
    id: row.id,
    botId: row.bot_id,
    name: row.name,
    text: row.text,
    at: row.at,
    failed: row.failed === 1,
    attachments: storedRefs(row.attachments),
    views: storedViews(row.views),
  }
}

/** Parses `messages` rows read in id order. */
function messagesOf(cursor: SqlStorageCursor<Record<string, SqlStorageValue>>): RoomMessage[] {
  return RoomMessageRow.array().parse(cursor.toArray()).map(toRoomMessage)
}

/** The room's latest `limit` messages, oldest first, read newest first and bounded in SQL. */
export function latestRoomMessages(storage: DurableObjectStorage, limit: number): RoomMessage[] {
  return messagesOf(
    storage.sql.exec("SELECT * FROM messages ORDER BY id DESC LIMIT ?", limit),
  ).toReversed()
}

/** What a member's next turn needs from the log. */
export interface MemberContext {
  /** What the member has not seen, as `unseenBy` over the whole log gives it. */
  unseen: RoomMessage[]
  /** The newest message's id (0 for an empty log), which keys the turn's delivery. */
  lastId: number
}

/**
 * A member's turn context, read from its last answer on (or the newest `FIRST_CONTEXT` messages
 * when it never answered) instead of the whole log. The boundary row is kept, so `unseenBy` finds
 * the same answer it would in the full log.
 */
export function memberContext(storage: DurableObjectStorage, botId: number): MemberContext {
  const log = messagesOf(
    storage.sql.exec(
      `SELECT * FROM messages WHERE id >= COALESCE(
        (SELECT MAX(id) FROM messages WHERE bot_id = ? AND failed = 0),
        (SELECT id FROM messages ORDER BY id DESC LIMIT 1 OFFSET ?),
        0
      ) ORDER BY id`,
      botId,
      FIRST_CONTEXT - 1,
    ),
  )

  return { unseen: unseenBy(log, botId), lastId: log.at(-1)?.id ?? 0 }
}

const AttachmentCell = z.object({ attachments: z.string() })

/**
 * Every file id the room's messages refer to, in log order (the UserHub's upload sweep). Reads only
 * the `attachments` cell of rows that hold files, through `messages_with_attachments`, and parses
 * each cell as the whole log would, so an unreadable cell still counts for nothing.
 */
export function roomAttachmentIds(storage: DurableObjectStorage): string[] {
  const rows = AttachmentCell.array().parse(
    storage.sql
      .exec(
        `SELECT attachments FROM messages
          WHERE attachments IS NOT NULL AND attachments NOT IN ('', '[]')
          ORDER BY id`,
      )
      .toArray(),
  )

  return rows.flatMap((row) => storedRefs(row.attachments).map((ref) => ref.id))
}
