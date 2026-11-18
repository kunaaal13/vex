import { HtmlView } from "@vex/core/attachments/html-view-schema"
import { type AttachmentRef, AttachmentRefs } from "@vex/core/attachments/schema"
import { botAgentName, parseRoomAgentName } from "@vex/core/auth/access"
import type { Bot } from "@vex/core/bots/schema"
import { TRAIL_PAGE_SIZE } from "@vex/core/chat/messages"
import { MAX_PINS } from "@vex/core/chat/pins"
import { roomNotice } from "@vex/core/notify/push-messages"
import {
  firstSpeakers,
  LIVE_MESSAGES,
  MAX_BOT_TURNS,
  mentionedIn,
  roomTurn,
  unseenBy,
} from "@vex/core/rooms/room-turns"
import {
  type Room,
  type RoomMessage,
  RoomPinInput,
  RoomSendInput,
  type RoomState,
} from "@vex/core/rooms/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { headAttachment } from "@vex/server/attachments/store"
import { disconnectBlockedAccount } from "@vex/server/auth/workos"
import { ROOM_AGENT_MIGRATIONS } from "@vex/server/database/room-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { AccountAccess, isDisabled } from "@vex/server/usage/monthly-turns"
import { Agent, type Connection, type ConnectionContext, getAgentByName } from "agents"
import { z } from "zod"

import {
  SocketSessionHash,
  agentSessionLive,
  sessionCallable as callable,
  agentSessionReady,
  agentSessionTags,
  agentUpgradeLive,
  broadcastToAgentSessions,
  closeAgentSessions,
} from "../transport/agents"
import { cancelOrphanSchedules } from "./schedules"

const MessageRow = z.object({
  id: z.int().positive(),
  bot_id: z.int().positive().nullable(),
  name: z.string(),
  text: z.string(),
  at: z.int(),
  failed: z.union([z.literal(0), z.literal(1)]),
  attachments: z.string().nullable(),
  views: z.string().nullable(),
})

type MessageRow = z.infer<typeof MessageRow>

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

const toMessage = (row: MessageRow): RoomMessage => ({
  id: row.id,
  botId: row.bot_id,
  name: row.name,
  text: row.text,
  at: row.at,
  failed: row.failed === 1,
  attachments: storedRefs(row.attachments),
  views: storedViews(row.views),
})

/**
 * One room (instance name = `userId:roomId`): the shared log, and the round of bot replies each
 * user message starts. Each member answers in its own "Room · <name>" chat on its BotAgent, as a
 * background turn, and the reply comes back here. Browsers read the live state.
 */
export class RoomAgent extends Agent<Env, RoomState> {
  override initialState: RoomState = { messages: [], pinned: [], working: null }

  private accessInstance: AccountAccess | undefined
  private access(userId: string): AccountAccess {
    return (this.accessInstance ??= new AccountAccess(this.env, userId))
  }

  override async fetch(request: Request): Promise<Response> {
    await this.lifecycle.start()

    return this.ctx.blockConcurrencyWhile(async () => {
      const owner = parseRoomAgentName(this.name)

      if (!owner || (await isDisabled(this.env, owner.userId)))
        return new Response("Unauthorized", { status: 401 })

      const current = await agentUpgradeLive(this.env, owner.userId, request)

      if (!current) return new Response("Unauthorized", { status: 401 })

      const response = await super.fetch(request)

      if (!(await isDisabled(this.env, owner.userId))) return response

      this.disconnectAccount()

      return new Response("Unauthorized", { status: 401 })
    })
  }

  override getConnectionTags(_connection: Connection, { request }: ConnectionContext): string[] {
    return agentSessionTags(request)
  }

  override shouldSendProtocolMessages(connection: Connection): boolean {
    return agentSessionReady(connection)
  }

  override broadcast(message: string | ArrayBuffer | ArrayBufferView, without?: string[]): void {
    broadcastToAgentSessions(this.getConnections(), message, without)
  }

  override async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.lifecycle.start()

    const owner = parseRoomAgentName(this.name)

    if (!owner || (await this.access(owner.userId).disabled(Date.now()))) {
      socket.close(1008, "Account disabled")

      if (owner) this.ctx.waitUntil(disconnectBlockedAccount(this.env, owner.userId))

      return
    }

    const signedIn = await agentSessionLive(this.env, owner.userId, this.ctx.getTags(socket))

    if (!signedIn) {
      socket.close(1008, "Session ended")

      return
    }

    await this.lifecycle.webSocketMessage(socket, message)
  }

  /** Closes this room's sockets after their session ended. */
  disconnectSessions(input?: string): void {
    const tokenHash = SocketSessionHash.parse(input)

    closeAgentSessions(this.getConnections(), tokenHash)
  }

  /** Closes the user's existing sockets when their account is disabled. */
  disconnectAccount(): void {
    for (const connection of this.getConnections()) connection.close(1008, "Account disabled")
  }

  private roundActive = false

  override onStart(): void {
    applyMigrations(this.ctx.storage, ROOM_AGENT_MIGRATIONS)
    this.ctx.waitUntil(cancelOrphanSchedules(this))

    // A restart ends the round that was running: its bot's reply is lost.
    if (this.state.working) {
      const { botId, name } = this.state.working

      this.add(botId, name, `${name} was interrupted. Ask again.`, true)
    }

    this.publish(null)
  }

  /** The room's latest messages, oldest first. DO RPC for the MCP tools. */
  recent(limit: number): { name: string; text: string }[] {
    return this.log()
      .slice(-limit)
      .map((message) => ({ name: message.name, text: message.text }))
  }

  /** Every file id this room's messages refer to (DO RPC for the UserHub's upload sweep). */
  attachmentIds(): string[] {
    return this.log().flatMap((message) => message.attachments.map((ref) => ref.id))
  }

  /** Short previews for the room's conversation rail. */
  @callable()
  messageTrail(input: { afterId: number }): RoomMessage[] {
    const { afterId } = z.object({ afterId: z.int().nonnegative() }).parse(input)

    return MessageRow.array()
      .parse(this.sql`SELECT id, bot_id, name, substr(text, 1, 320) AS text, at, failed,
        attachments, NULL AS views FROM messages WHERE id > ${afterId} ORDER BY id LIMIT ${TRAIL_PAGE_SIZE}`)
      .map(toMessage)
  }

  /** One page of room messages before the given message. */
  @callable()
  history(input: { beforeId: number }): RoomMessage[] {
    const { beforeId } = z.object({ beforeId: z.int().positive() }).parse(input)

    return MessageRow.array()
      .parse(
        this.sql`SELECT * FROM messages WHERE id < ${beforeId} ORDER BY id DESC LIMIT ${LIVE_MESSAGES}`,
      )
      .map(toMessage)
      .toReversed()
  }

  /** One page of room messages after the given message. */
  @callable()
  historyAfter(input: { afterId: number }): RoomMessage[] {
    const { afterId } = z.object({ afterId: z.int().nonnegative() }).parse(input)

    return MessageRow.array()
      .parse(
        this.sql`SELECT * FROM messages WHERE id > ${afterId} ORDER BY id LIMIT ${LIVE_MESSAGES}`,
      )
      .map(toMessage)
  }

  /** Changes a room bookmark and broadcasts it to every open room. */
  @callable()
  pinMessage(input: RoomPinInput): void {
    const { id, pinned } = RoomPinInput.parse(input)
    const existing = this.state.pinned ?? []
    const [message] = this.sql`SELECT id FROM messages WHERE id = ${id}`

    if (!message) throw new Error("That message no longer exists")

    if (pinned && !existing.includes(id) && existing.length >= MAX_PINS)
      throw new Error(`Unpin a message first: a room keeps at most ${MAX_PINS} pins`)

    const next = pinned ? [...new Set([...existing, id])] : existing.filter((item) => item !== id)

    this.setState({ ...this.state, pinned: next })
  }

  /**
   * Posts the user's message and starts the round of replies. A repeated `clientId` is a no-op.
   * Attached files must be in the owner's bucket; their name, type and size come from R2.
   */
  @callable()
  async send(input: RoomSendInput): Promise<void> {
    const { text, clientId, attachments: claimed } = RoomSendInput.parse(input)

    // Before any check: awaiting R2 lets other calls in, so the checks below run after it.
    const attachments = await this.storedAttachments(claimed)

    const [seen] = this.sql`SELECT 1 AS seen FROM client_ids WHERE client_id = ${clientId}`

    if (seen) return

    if (this.state.working) throw new Error(`${this.state.working.name} is still answering`)

    if (this.roundActive) throw new Error("The room is still answering")

    this.sql`INSERT INTO client_ids (client_id) VALUES (${clientId})`
    this.add(null, "User", text, false, attachments)
    this.roundActive = true
    this.ctx.waitUntil(
      this.round(text, clientId)
        .catch((cause: unknown) => {
          console.error("room round failed", cause)
          this.add(null, "Room", errorMessage(cause, "The bots stopped answering"), true)
          this.publish(null)
        })
        .finally(() => {
          this.roundActive = false
        }),
    )
  }

  /** The owner's stored copy of each file; a file that is not in their bucket fails the send. */
  private async storedAttachments(refs: readonly AttachmentRef[]): Promise<AttachmentRef[]> {
    if (refs.length === 0) return []

    const owner = parseRoomAgentName(this.name)

    if (!owner) throw new Error("This room cannot take files")

    const stored = await Promise.all(
      refs.map((ref) => headAttachment(this.env.BLOBS, owner.userId, ref.id)),
    )

    const missing = refs.find((_, index) => !stored[index])

    if (missing) throw new Error(`${missing.name} is no longer uploaded. Attach it again.`)

    return stored.filter((ref) => ref !== null)
  }

  /** Every member the message names (or all of them) answers in turn; @mentions hand over. */
  private async round(text: string, roundId: string): Promise<void> {
    const owner = parseRoomAgentName(this.name)

    if (!owner) return

    const hub = await getAgentByName(this.env.USER_HUB, owner.userId)
    const room = await hub.getRoom(owner.roomId)

    if (!room) return

    const bots = await hub.listBots()
    const members = room.botIds.flatMap((id) => bots.find((bot) => bot.id === id) ?? [])
    const queue = firstSpeakers(text, members)
    const replies: { name: string; text: string }[] = []

    for (let turns = 0; turns < MAX_BOT_TURNS && queue.length > 0; turns++) {
      const next = queue.shift()
      const bot = members.find((member) => member.id === next)

      if (!bot) continue

      const reply = await this.ask(owner.userId, room, members, bot)

      if (reply === null) continue

      replies.push({ name: bot.name, text: reply })

      // A hand-off: members the reply @mentions answer next, once each per round.
      for (const id of mentionedIn(reply, members)) {
        if (id !== bot.id && !queue.includes(id)) queue.push(id)
      }
    }

    this.publish(null)

    // Nobody had the room open: one push for the whole round.
    if (replies.length > 0 && [...this.getConnections()].length === 0) {
      await hub.notify(roomNotice(room, replies, roundId)).catch(() => undefined)
    }
  }

  /** One member's turn: show it what it has not seen, log its reply. Null when it could not answer. */
  private async ask(
    userId: string,
    room: Room,
    members: readonly Bot[],
    bot: Bot,
  ): Promise<string | null> {
    const log = this.log()
    const unseen = unseenBy(log, bot.id)

    const turn = roomTurn({
      room: room.name,
      members: members.map((member) => member.name),
      bot: bot.name,
      unseen,
    })

    try {
      const agent = await getAgentByName(this.env.BOT_AGENT, botAgentName(userId, bot.id))
      const threadId = await agent.roomThread({ id: room.id, name: room.name })

      // The room page watches this chat to stream the reply and show its approval cards.
      this.publish({ botId: bot.id, name: bot.name, threadId })

      const reply = await agent.roomMessage(
        { id: room.id, name: room.name },
        turn.text,
        `room:${room.id}:${log.at(-1)?.id ?? 0}:${bot.id}`,
        turn.attachments,
      )

      if (reply === null) {
        this.add(bot.id, bot.name, `${bot.name} is busy in its room chat. Try again shortly.`, true)

        return null
      }

      this.add(bot.id, bot.name, reply.text || "(no reply)", false, reply.files, reply.views)

      return reply.text
    } catch (cause) {
      this.add(bot.id, bot.name, errorMessage(cause, `${bot.name} could not answer`), true)

      return null
    }
  }

  private add(
    botId: number | null,
    name: string,
    text: string,
    failed: boolean,
    attachments: readonly AttachmentRef[] = [],
    views: readonly HtmlView[] = [],
  ): void {
    const files = attachments.length > 0 ? JSON.stringify(attachments) : null
    const rendered = views.length > 0 ? JSON.stringify(views) : null

    this.sql`INSERT INTO messages (bot_id, name, text, at, failed, attachments, views)
      VALUES (${botId}, ${name}, ${text}, ${Date.now()}, ${failed ? 1 : 0}, ${files}, ${rendered})`
    this.publish(this.state.working)
  }

  /** The whole log, oldest first. */
  private log(): RoomMessage[] {
    return MessageRow.array()
      .parse(this.sql`SELECT * FROM messages ORDER BY id`)
      .map(toMessage)
  }

  /** Pushes the recent log and who is answering to every open room page. */
  private publish(working: RoomState["working"]): void {
    const recent = MessageRow.array()
      .parse(this.sql`SELECT * FROM messages ORDER BY id DESC LIMIT ${LIVE_MESSAGES}`)
      .map(toMessage)
      .toReversed()

    this.setState({ messages: recent, working, pinned: this.state.pinned ?? [] })
  }
}
