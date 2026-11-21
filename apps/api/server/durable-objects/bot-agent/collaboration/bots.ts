import type { HtmlView } from "@vex/core/attachments/html-view-schema"
import type { AttachmentRef } from "@vex/core/attachments/schema"
import { parseBotAgentName } from "@vex/core/auth/access"
import type { Room } from "@vex/core/rooms/schema"
import { queuedAttachments, storedViews } from "@vex/server/chat/attachment-cells"
import {
  createThread,
  listThreads,
  renameThread,
  threadExists,
} from "@vex/server/chat/thread-store"
import { getAgentByName } from "agents/routing"

import { withAttachmentPins } from "../../attachment-pins"
import { publishThreads } from "../conversation/events"
import type { BotHost } from "../host"

/** Bot to bot and rooms: another bot's question or a room's round, answered in its own chat. */

/** The chat this bot answers another bot's requests in ("Bot · <name>"), made on first use. */
export function botThread(host: BotHost, fromName: string): number {
  return namedThread(host, `Bot · ${fromName}`)
}

/** This bot's chat with exactly this title, made on first use. */
export function namedThread(host: BotHost, title: string): number {
  const existing = listThreads(host.storage).find((thread) => thread.title === title)

  if (existing) return existing.id

  const threadId = createThread(host.storage, Date.now())

  renameThread(host.storage, threadId, title)
  publishThreads(host)

  return threadId
}

/** The chat this bot answers a room in ("Room · <name>"), made on first use and renamed with the room. */
export function roomThread(host: BotHost, room: { id: number; name: string }): number {
  const title = `Room · ${room.name}`

  const [mapped] = host.sql<{ thread_id: number }>`
    SELECT thread_id FROM room_threads WHERE room_id = ${room.id}`

  const existing = mapped && threadExists(host.storage, mapped.thread_id) ? mapped.thread_id : null

  const threadId = existing ?? createThread(host.storage, Date.now())

  if (existing === null) {
    host.sql`INSERT OR REPLACE INTO room_threads (room_id, thread_id)
      VALUES (${room.id}, ${threadId})`
  }

  // The room was renamed: follow it.
  if (listThreads(host.storage).find((thread) => thread.id === threadId)?.title !== title) {
    renameThread(host.storage, threadId, title)
    publishThreads(host)
  }

  return threadId
}

async function readRoomRoster(
  env: Env,
  userId: string,
  roomId: number,
): Promise<Room["botIds"] | null> {
  const hub = await getAgentByName(env.USER_HUB, userId)
  const room = await hub.getRoom(roomId)

  return room?.botIds ?? null
}

/**
 * A room's turn for this bot (DO RPC from its RoomAgent): `text` is what the room said since this
 * bot last spoke. Runs in the room's chat here as a normal turn, so asks open approval cards the
 * room page shows, and returns the reply; null when that chat is busy or this message already ran.
 * `attachments` are the room's files this bot has not seen; each is checked against R2 again.
 * The answer carries the files the bot shared and the views it rendered in that turn.
 */
export async function roomMessage(
  host: BotHost,
  room: { id: number; name: string },
  text: string,
  clientId: string,
  attachments: readonly AttachmentRef[] = [],
  readRoster = readRoomRoster,
): Promise<{ text: string; files: AttachmentRef[]; views: HtmlView[] } | null> {
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error("This bot cannot take files")

  return withAttachmentPins(host.env, owner.userId, attachments, async (files) => {
    // The room queued this turn using an earlier roster. Check after attachment preparation.
    const roster = await readRoster(host.env, owner.userId, room.id).catch(() => null)

    if (!roster?.includes(owner.botId))
      throw new Error("Could not confirm this bot is still in the room.")

    const threadId = roomThread(host, room)

    const run = await host.backgroundTurn({
      threadId,
      text,
      clientId,
      // Only its `User:` lines are the person's; the other lines are bots'.
      origin: "room",
      attachments: files,
      label: `Room · ${room.name}`,
      hops: 1,
      interactive: true,
      watched: true,
      // The room sends its own push when the round ends.
      quiet: () => true,
    })

    if (run.status === "stop_unconfirmed") throw new Error(run.reply)

    if (run.status !== "ran") return null

    return { text: run.reply, ...turnShares(host, run.turnId) }
  })
}

/**
 * The files of one chat, oldest first: what the user attached and what the bot shared with
 * `file_create`. `message_bot` hands these over by name.
 */
export function chatFiles(host: BotHost, threadId: number): AttachmentRef[] {
  const rows = host.sql<{ files: string | null }>`
    SELECT CASE type WHEN 'user_msg' THEN json_extract(payload, '$.attachments')
      ELSE json_extract(payload, '$.files') END AS files
    FROM events
    WHERE thread_id = ${threadId} AND type IN ('user_msg', 'tool_end')
    ORDER BY seq`

  return rows.flatMap((row) => queuedAttachments(row.files))
}

/** Files (`file_create`) and views (`render_html`) one turn shared, for the room log. */
export function turnShares(host: BotHost, turnId: number) {
  const rows = host.sql<{ files: string | null; view: string | null }>`
    SELECT json_extract(payload, '$.files') AS files, json_extract(payload, '$.view') AS view
    FROM events
    WHERE turn_id = ${turnId} AND type = 'tool_end'
      AND (json_extract(payload, '$.files') IS NOT NULL
        OR json_extract(payload, '$.view') IS NOT NULL)
    ORDER BY seq`

  return {
    files: rows.flatMap((row) => queuedAttachments(row.files)),
    views: rows.flatMap((row) => storedViews(row.view)),
  }
}
