import { botAgentName, parseRoomAgentName } from "@kriyabot/auth/access"
import { roomNotice } from "@kriyabot/notify/push-messages"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import {
  type Room,
  type RoomMessage,
  RoomSendInput,
  type RoomState,
} from "@kriyabot/protocol/rooms"
import {
  firstSpeakers,
  LIVE_MESSAGES,
  MAX_BOT_TURNS,
  mentionedIn,
  roomTurnText,
  unseenBy,
} from "@kriyabot/rooms/room-turns"
import { errorMessage } from "@kriyabot/shared/errors"
import { Agent, callable, getAgentByName } from "agents"
import { z } from "zod"

const MessageRow = z.object({
  id: z.int().positive(),
  bot_id: z.int().positive().nullable(),
  name: z.string(),
  text: z.string(),
  at: z.int(),
  failed: z.union([z.literal(0), z.literal(1)]),
})

type MessageRow = z.infer<typeof MessageRow>

const toMessage = (row: MessageRow): RoomMessage => ({
  id: row.id,
  botId: row.bot_id,
  name: row.name,
  text: row.text,
  at: row.at,
  failed: row.failed === 1,
})

/**
 * One room (instance name = `userId:roomId`): the shared log, and the round of bot replies each
 * user message starts. Each member answers in its own "Room · <name>" chat on its BotAgent, as a
 * background turn, and the reply comes back here. Browsers read the live state.
 */
export class RoomAgent extends Agent<Env, RoomState> {
  override initialState: RoomState = { messages: [], working: null }

  override onStart(): void {
    this.sql`CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      bot_id INTEGER,
      name TEXT NOT NULL,
      text TEXT NOT NULL,
      at INTEGER NOT NULL,
      failed INTEGER NOT NULL DEFAULT 0
    )`
    this.sql`CREATE TABLE IF NOT EXISTS client_ids (client_id TEXT PRIMARY KEY)`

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

  /** Posts the user's message and starts the round of replies. A repeated `clientId` is a no-op. */
  @callable()
  send(input: RoomSendInput): void {
    const { text, clientId } = RoomSendInput.parse(input)

    if (this.state.working) throw new Error(`${this.state.working.name} is still answering`)

    const [seen] = this.sql`SELECT 1 AS seen FROM client_ids WHERE client_id = ${clientId}`

    if (seen) return

    this.sql`INSERT INTO client_ids (client_id) VALUES (${clientId})`
    this.add(null, "User", text, false)
    this.ctx.waitUntil(
      this.round(text).catch((cause: unknown) => {
        console.error("room round failed", cause)
        this.add(null, "Room", errorMessage(cause, "The bots stopped answering"), true)
        this.publish(null)
      }),
    )
  }

  /** Every member the message names (or all of them) answers in turn; @mentions hand over. */
  private async round(text: string): Promise<void> {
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
      await hub.notify(roomNotice(room, replies)).catch(() => undefined)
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
    const turnText = roomTurnText({
      room: room.name,
      members: members.map((member) => member.name),
      bot: bot.name,
      unseen: unseenBy(log, bot.id),
    })

    try {
      const agent = await getAgentByName(this.env.BOT_AGENT, botAgentName(userId, bot.id))
      const threadId = await agent.roomThread({ id: room.id, name: room.name })

      // The room page watches this chat to stream the reply and show its approval cards.
      this.publish({ botId: bot.id, name: bot.name, threadId })

      const reply = await agent.roomMessage(
        { id: room.id, name: room.name },
        turnText,
        `room:${room.id}:${log.at(-1)?.id ?? 0}:${bot.id}`,
      )

      if (reply === null) {
        this.add(bot.id, bot.name, `${bot.name} is busy in its room chat. Try again shortly.`, true)

        return null
      }

      this.add(bot.id, bot.name, reply || "(no reply)", false)

      return reply
    } catch (cause) {
      this.add(bot.id, bot.name, errorMessage(cause, `${bot.name} could not answer`), true)

      return null
    }
  }

  private add(botId: number | null, name: string, text: string, failed: boolean): void {
    this.sql`INSERT INTO messages (bot_id, name, text, at, failed)
      VALUES (${botId}, ${name}, ${text}, ${Date.now()}, ${failed ? 1 : 0})`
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

    this.setState({ messages: recent, working })
  }
}
