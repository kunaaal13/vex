import { parseBotAgentName } from "@kriyabot/auth/access"
import { buildContext } from "@kriyabot/chat/context"
import {
  appendEvent,
  endTurn,
  eventsAfter,
  interruptOpenTurns,
  openTurnOf,
  startTurn,
  threadExists,
  threadMessages,
  turnOfClientId,
} from "@kriyabot/chat/event-store"
import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { engineById } from "@kriyabot/engines/catalog"
import { runEngine } from "@kriyabot/engines/run-engine"
import {
  SendInput,
  type ServerMessage,
  type SocketErrorCode,
  SubscribeInput,
} from "@kriyabot/protocol/bot-socket"
import type { EventRecord, LogEvent } from "@kriyabot/protocol/event-log"
import { getAgentByName, Agent, callable } from "agents"

/** Errors a browser can branch on: the message starts with a `SocketErrorCode`. */
function socketError(code: SocketErrorCode, message: string): Error {
  return new Error(`${code}: ${message}`)
}

/** One per bot (instance name = userId:botId): the event log, its projections, and turns. */
export class BotAgent extends Agent<Env> {
  override onStart(): void {
    applyMigrations(this.ctx.storage, BOT_AGENT_MIGRATIONS)

    // Every bot starts with one thread, so the first message has somewhere to go.
    this.sql`INSERT INTO threads (id, title, created_at)
      SELECT 1, NULL, ${Date.now()} WHERE NOT EXISTS (SELECT 1 FROM threads)`

    for (const record of interruptOpenTurns(this.ctx.storage, Date.now())) this.publish(record)
  }

  /** Replays a thread's events after `fromSeq`. Live events then arrive as `events` broadcasts. */
  @callable()
  subscribe(input: SubscribeInput): EventRecord[] {
    const { threadId, fromSeq } = SubscribeInput.parse(input)

    if (!threadExists(this.ctx.storage, threadId)) throw socketError("not_found", "No such thread")

    return eventsAfter(this.ctx.storage, threadId, fromSeq)
  }

  /** Starts a turn answering `text`. Repeating a `clientId` returns the turn it already started. */
  @callable()
  send(input: SendInput): { turnId: number } {
    const parsed = SendInput.safeParse(input)

    if (!parsed.success)
      throw socketError("invalid_input", parsed.error.issues[0]?.message ?? "Invalid message")

    const { threadId, text, clientId } = parsed.data

    const repeated = turnOfClientId(this.ctx.storage, clientId)

    if (repeated !== null) return { turnId: repeated }

    if (!threadExists(this.ctx.storage, threadId)) throw socketError("not_found", "No such thread")

    if (openTurnOf(this.ctx.storage, threadId)) {
      throw socketError("busy", "A reply is still being written in this thread")
    }

    const turnId = startTurn(this.ctx.storage, threadId, Date.now())

    this.append(threadId, turnId, { type: "user_msg", text, clientId })

    this.ctx.waitUntil(this.runTurn(threadId, turnId))

    return { turnId }
  }

  private append(threadId: number, turnId: number, event: LogEvent): EventRecord {
    const record = appendEvent(this.ctx.storage, { threadId, turnId, event, at: Date.now() })

    this.publish(record)

    return record
  }

  private publish(record: EventRecord): void {
    const message: ServerMessage = { type: "events", threadId: record.threadId, events: [record] }

    this.broadcast(JSON.stringify(message))
  }

  private async runTurn(threadId: number, turnId: number): Promise<void> {
    let outcome: "done" | "error" = "error"

    try {
      const owner = parseBotAgentName(this.name)

      if (!owner) throw new Error(`Malformed bot name: ${this.name}`)

      const hub = await getAgentByName(this.env.USER_HUB, owner.userId)
      const bot = await hub.getBot(owner.botId)
      const profile = bot ? engineById(bot.engineId) : undefined

      if (!bot || !profile) throw new Error("This bot or its engine no longer exists")

      const apiKey = profile.keyProvider ? await hub.getApiKey(profile.keyProvider) : null

      const input = buildContext(bot, threadMessages(this.ctx.storage, threadId), new Date())

      if (!input) throw new Error("Nothing to answer in this thread")

      const stream = runEngine(
        profile,
        { ai: this.env.AI, gatewayId: this.env.AI_GATEWAY_ID },
        {
          model: bot.model,
          input,
          ...(apiKey ? { apiKey } : {}),
          metadata: { userId: owner.userId, botId: String(owner.botId), turnId: String(turnId) },
        },
      )

      for await (const event of stream) {
        this.append(threadId, turnId, event)

        if (event.type === "done") outcome = "done"

        if (event.type === "done" || event.type === "error") return
      }

      this.append(threadId, turnId, {
        type: "error",
        message: "The engine stopped without finishing",
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : "The reply failed"

      this.append(threadId, turnId, { type: "error", message })
    } finally {
      endTurn(this.ctx.storage, turnId, outcome, Date.now())
    }
  }
}
