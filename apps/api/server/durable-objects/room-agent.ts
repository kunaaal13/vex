import type { HtmlView } from "@vex/core/attachments/html-view-schema"
import type { AttachmentRef } from "@vex/core/attachments/schema"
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
} from "@vex/core/rooms/room-turns"
import {
  type Room,
  type RoomMessage,
  RoomPinInput,
  RoomSendInput,
  type RoomState,
} from "@vex/core/rooms/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { disconnectBlockedAccount } from "@vex/server/auth/workos"
import { ROOM_AGENT_MIGRATIONS } from "@vex/server/database/room-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import {
  latestRoomMessages,
  memberContext,
  roomAttachmentIds,
  RoomMessageRow,
  toRoomMessage,
} from "@vex/server/rooms/room-log"
import { acceptRoomSend } from "@vex/server/rooms/room-send"
import { AccountAccess, isDisabled } from "@vex/server/usage/monthly-turns"
import { Agent, type Connection, type ConnectionContext, getAgentByName } from "agents"
import { z } from "zod"

import { closeSessionSockets } from "../transport/agent-sockets"
import {
  SocketSessionTarget,
  authorizeAgentMessage,
  sessionCallable as callable,
  agentSessionReady,
  agentSessionTags,
  agentUpgradeLive,
  broadcastToAgentSessions,
  closeAgentSessions,
} from "../transport/agents"
import { withAttachmentPins } from "./attachment-pins"
import { cancelOrphanSchedules } from "./schedules"

/** How many of the newest message client ids a room keeps to ignore resends. */
const CLIENT_IDS_KEPT = 500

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
      if (owner) this.ctx.waitUntil(disconnectBlockedAccount(this.env, owner.userId))

      socket.close(1008, "Account disabled")

      return
    }

    const signedIn = await authorizeAgentMessage(
      this.env,
      owner.userId,
      socket,
      this.ctx.getTags(socket),
    )

    if (!signedIn) return

    await this.lifecycle.webSocketMessage(socket, message)
  }

  /** Closes this room's sockets after their session ended. */
  async disconnectSessions(input: SocketSessionTarget): Promise<void> {
    const target = SocketSessionTarget.parse(input)
    const owner = parseRoomAgentName(this.name)

    if (owner) await closeAgentSessions(this.env, owner.userId, this.getConnections(), target)
  }

  /** Closes the user's existing sockets when their account is disabled. */
  disconnectAccount(): void {
    closeSessionSockets(this.getConnections(), 1008, "Account disabled")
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
  recent(input: number): { name: string; text: string }[] {
    const limit = z.int().positive().parse(input)

    return latestRoomMessages(this.ctx.storage, limit).map((message) => ({
      name: message.name,
      text: message.text,
    }))
  }

  /** Every file id this room's messages refer to (DO RPC for the UserHub's upload sweep). */
  attachmentIds(): string[] {
    return roomAttachmentIds(this.ctx.storage)
  }

  /** Short previews for the room's conversation rail. */
  @callable()
  messageTrail(input: { afterId: number }): RoomMessage[] {
    const { afterId } = z.object({ afterId: z.int().nonnegative() }).parse(input)

    return RoomMessageRow.array()
      .parse(this.sql`SELECT id, bot_id, name, substr(text, 1, 320) AS text, at, failed,
        attachments, NULL AS views FROM messages WHERE id > ${afterId} ORDER BY id LIMIT ${TRAIL_PAGE_SIZE}`)
      .map(toRoomMessage)
  }

  /** One page of room messages before the given message. */
  @callable()
  history(input: { beforeId: number }): RoomMessage[] {
    const { beforeId } = z.object({ beforeId: z.int().positive() }).parse(input)

    return RoomMessageRow.array()
      .parse(
        this.sql`SELECT * FROM messages WHERE id < ${beforeId} ORDER BY id DESC LIMIT ${LIVE_MESSAGES}`,
      )
      .map(toRoomMessage)
      .toReversed()
  }

  /** One page of room messages after the given message. */
  @callable()
  historyAfter(input: { afterId: number }): RoomMessage[] {
    const { afterId } = z.object({ afterId: z.int().nonnegative() }).parse(input)

    return RoomMessageRow.array()
      .parse(
        this.sql`SELECT * FROM messages WHERE id > ${afterId} ORDER BY id LIMIT ${LIVE_MESSAGES}`,
      )
      .map(toRoomMessage)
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
    const owner = parseRoomAgentName(this.name)

    if (!owner) throw new Error("This room cannot take files")

    return withAttachmentPins(this.env, owner.userId, claimed, async (attachments) => {
      acceptRoomSend(
        this.ctx.storage,
        { text, clientId, attachments, at: Date.now() },
        {
          busy: () => {
            if (this.state.working) return `${this.state.working.name} is still answering`

            return this.roundActive ? "The room is still answering" : null
          },
          startRound: () => {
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
          },
          publish: () => {
            // A resend comes within moments; retain only the newest accepted ids.
            this.sql`DELETE FROM client_ids
              WHERE rowid <= (SELECT MAX(rowid) FROM client_ids) - ${CLIENT_IDS_KEPT}`
            this.publish(this.state.working)
          },
        },
      )
    })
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
      const current = await hub.getRoom(owner.roomId)

      if (!current) {
        try {
          this.publish(null)
        } catch {
          // Deletion may already have destroyed the room's local log.
        }

        return
      }

      // Keep the original round order and leave any new members for the next round.
      const eligible = members.filter((member) => current.botIds.includes(member.id))
      const bot = eligible.find((member) => member.id === next)

      if (!bot) continue

      const reply = await this.ask(owner.userId, current, eligible, bot)

      if (reply === null) continue

      replies.push({ name: bot.name, text: reply })

      // Queue @mentioned members without adding duplicate pending turns.
      for (const id of mentionedIn(reply, eligible)) {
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
    const { unseen, lastId } = memberContext(this.ctx.storage, bot.id)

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
        `room:${room.id}:${lastId}:${bot.id}`,
        turn.attachments,
      )

      if (reply === null) {
        this.add(bot.id, bot.name, `${bot.name} is busy in its room chat. Try again shortly.`, true)

        return null
      }

      await withAttachmentPins(this.env, userId, reply.files, async (files) => {
        this.add(bot.id, bot.name, reply.text || "(no reply)", false, files, reply.views)
      })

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

  /** Pushes the recent log and who is answering to every open room page. */
  private publish(working: RoomState["working"]): void {
    const recent = latestRoomMessages(this.ctx.storage, LIVE_MESSAGES)

    this.setState({ messages: recent, working, pinned: this.state.pinned ?? [] })
  }
}
