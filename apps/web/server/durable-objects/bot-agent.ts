import { parseBotAgentName } from "@kriyabot/auth/access"
import { buildContext } from "@kriyabot/chat/context"
import {
  appendEvent,
  cardById,
  deleteRule,
  endTurn,
  eventsAfter,
  interruptOpenTurns,
  openCards,
  openTurnOf,
  rulesOf,
  saveRule,
  startTurn,
  threadExists,
  threadMessages,
  turnOfClientId,
} from "@kriyabot/chat/event-store"
import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { engineById } from "@kriyabot/engines/catalog"
import type { ToolCallOutcome, ToolCallRequest } from "@kriyabot/engines/engine"
import { runEngine } from "@kriyabot/engines/run-engine"
import {
  AnswerInput,
  SendInput,
  SetRuleInput,
  type ServerMessage,
  type SocketErrorCode,
  SubscribeInput,
} from "@kriyabot/protocol/bot-socket"
import type { CardDecision, EventRecord, LogEvent } from "@kriyabot/protocol/event-log"
import { ToolDef } from "@kriyabot/protocol/tool-catalog"
import { decide } from "@kriyabot/rules/decide"
import { BUILTIN_TOOLS, MEMORY_FILE } from "@kriyabot/tools/builtin-catalog"
import { runBuiltin } from "@kriyabot/tools/builtin-tools"
import { callFingerprint, isRunaway } from "@kriyabot/tools/loop-guard"
import { handleGatewayMessage } from "@kriyabot/tools/mcp-gateway"
import { readMemory } from "@kriyabot/tools/memory-store"
import { getAgentByName, Agent, callable } from "agents"

/** Unanswered approval cards close as `expired` (denied) after this long. */
const CARD_TTL_SECONDS = 24 * 60 * 60

/** Errors a browser can branch on: the message starts with a `SocketErrorCode`. */
function socketError(code: SocketErrorCode, message: string): Error {
  return new Error(`${code}: ${message}`)
}

/** Shortens a tool call's arguments for an approval card. */
function describeInput(input: unknown): string {
  const text = JSON.stringify(input) ?? ""

  return text.length > 600 ? `${text.slice(0, 600)}…` : text
}

/** What one running turn needs to execute tools. */
interface TurnTools {
  threadId: number
  turnId: number
  botId: number
  userId: string
  defs: ReadonlyMap<string, ToolDef>
  background: boolean
  /** Fingerprints of this turn's calls, for the loop guard. */
  calls: string[]
  /** Action classes the user declined this turn: later calls skip the card and are declined. */
  declined: Set<string>
}

/** One per bot (instance name = userId:botId): the event log, its projections, and turns. */
export class BotAgent extends Agent<Env> {
  /** Approval cards a running turn is waiting on, by card id. Lost on restart; see `onStart`. */
  private readonly waiting = new Map<string, (decision: CardDecision) => void>()

  /** Turns running right now, by turn id: the gateway serves tools only to these. */
  private readonly running = new Map<number, TurnTools>()

  override onStart(): void {
    applyMigrations(this.ctx.storage, BOT_AGENT_MIGRATIONS)

    // Every bot starts with one thread, so the first message has somewhere to go.
    this.sql`INSERT INTO threads (id, title, created_at)
      SELECT 1, NULL, ${Date.now()} WHERE NOT EXISTS (SELECT 1 FROM threads)`

    // A restart ends every running turn, so nothing can still be waiting on these cards.
    for (const card of openCards(this.ctx.storage)) {
      this.append(card.thread_id, card.turn_id, {
        type: "answer",
        cardId: card.id,
        decision: "expired",
      })
    }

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

  /**
   * One MCP JSON-RPC message from `/gw/mcp`, for a turn the caller's token names. The entry has
   * verified the token; the turn must still be running here. Returns the JSON response, or null
   * for a notification. DO RPC only.
   */
  async gatewayRequest(turnId: number, body: string): Promise<string | null> {
    const turn = this.running.get(turnId)

    if (!turn) {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32_000, message: "That turn is not running" },
      })
    }

    let message: unknown

    try {
      message = JSON.parse(body)
    } catch {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32_700, message: "Parse error" },
      })
    }

    const response = await handleGatewayMessage(message, {
      tools: [...turn.defs.values()],
      callTool: (name, args) =>
        this.runTool(turn, { callId: `gw-${crypto.randomUUID()}`, name, input: args }),
    })

    return response ? JSON.stringify(response) : null
  }

  /** Settles an open approval card. `always` also saves an allow rule for the tool's action class. */
  @callable()
  answer(input: AnswerInput): void {
    const { cardId, decision } = AnswerInput.parse(input)

    this.settleCard(cardId, decision)
  }

  /** Saved rules, as `{ actionClass: mode }`. */
  @callable()
  listRules(): Record<string, "allow" | "ask" | "block"> {
    return Object.fromEntries(rulesOf(this.ctx.storage))
  }

  @callable()
  setRule(input: SetRuleInput): void {
    const { actionClass, mode } = SetRuleInput.parse(input)

    if (mode === null) deleteRule(this.ctx.storage, actionClass)
    else saveRule(this.ctx.storage, actionClass, mode, Date.now())
  }

  /** Scheduled when a card opens; closes it as `expired` if nobody answered. */
  expireCard(payload: { cardId: string }): void {
    this.settleCard(payload.cardId, "expired")
  }

  private settleCard(cardId: string, decision: CardDecision): void {
    const card = cardById(this.ctx.storage, cardId)

    if (!card) throw socketError("not_found", "No such card")

    if (card.state !== "open") return

    this.append(card.thread_id, card.turn_id, { type: "answer", cardId, decision })

    this.waiting.get(cardId)?.(decision)
    this.waiting.delete(cardId)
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

  /** Opens an approval card for a call and waits for its answer. */
  private async approve(
    turn: TurnTools,
    call: ToolCallRequest,
    def: ToolDef,
  ): Promise<CardDecision> {
    const cardId = call.callId
    const decision = new Promise<CardDecision>((resolve) => this.waiting.set(cardId, resolve))

    this.append(turn.threadId, turn.turnId, {
      type: "approval",
      cardId,
      action: def.name,
      detail: describeInput(call.input),
    })

    await this.schedule(CARD_TTL_SECONDS, "expireCard", { cardId })

    const answer = await decision

    if (answer === "always") saveRule(this.ctx.storage, def.actionClass, "allow", Date.now())

    return answer
  }

  /** Runs an allowed call where its tool lives. */
  private async dispatch(
    turn: TurnTools,
    call: ToolCallRequest,
    def: ToolDef,
  ): Promise<ToolCallOutcome> {
    if (def.origin.kind === "mcp") {
      const hub = await getAgentByName(this.env.USER_HUB, turn.userId)
      const shaped = await hub.callMcpTool(turn.botId, {
        serverId: def.origin.serverId,
        toolName: def.origin.toolName,
        argsJson: JSON.stringify(call.input ?? {}),
      })

      return { ok: !shaped.isError, output: shaped.text }
    }

    return runBuiltin(this.ctx.storage, def.name, call.input, Date.now())
  }

  /** Every tool call of a turn: log it, apply the rules (maybe asking first), run it, log the result. */
  private async runTool(turn: TurnTools, call: ToolCallRequest): Promise<ToolCallOutcome> {
    const def = turn.defs.get(call.name)
    const { threadId, turnId } = turn

    this.append(threadId, turnId, {
      type: "tool_start",
      callId: call.callId,
      name: call.name,
      input: call.input,
    })

    const finish = (outcome: ToolCallOutcome): ToolCallOutcome => {
      this.append(threadId, turnId, {
        type: "tool_end",
        callId: call.callId,
        output: outcome.output,
        ok: outcome.ok,
      })

      return outcome
    }

    if (!def) return finish({ ok: false, output: `Unknown tool ${call.name}` })

    const fingerprint = callFingerprint(call.name, call.input)

    if (isRunaway(turn.calls, fingerprint)) {
      return finish({ ok: false, output: "Stopped: the same call was repeated too many times" })
    }

    turn.calls.push(fingerprint)

    const mode = decide(rulesOf(this.ctx.storage), def, { background: turn.background })

    if (mode === "block") return finish({ ok: false, output: "Blocked by this bot's rules" })

    const declined = {
      ok: false,
      output:
        "The user declined this tool for now. Do not call it again this turn; answer without it.",
    }

    if (mode === "ask" && turn.declined.has(def.actionClass)) return finish(declined)

    if (mode === "ask") {
      const decision = await this.approve(turn, call, def)

      if (decision === "deny") {
        turn.declined.add(def.actionClass)

        return finish(declined)
      }

      if (decision === "expired")
        return finish({ ok: false, output: "Nobody approved this call in time" })
    }

    try {
      return finish(await this.dispatch(turn, call, def))
    } catch (error) {
      return finish({
        ok: false,
        output: error instanceof Error ? error.message : "The tool failed",
      })
    }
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
      const tools = [
        ...BUILTIN_TOOLS,
        ...ToolDef.array().parse(JSON.parse(await hub.toolsForBot(owner.botId))),
      ]

      const input = buildContext(
        bot,
        threadMessages(this.ctx.storage, threadId),
        new Date(),
        undefined,
        readMemory(this.ctx.storage, MEMORY_FILE)?.body ?? null,
      )

      if (!input) throw new Error("Nothing to answer in this thread")

      const turn: TurnTools = {
        threadId,
        turnId,
        botId: owner.botId,
        userId: owner.userId,
        defs: new Map(tools.map((def) => [def.name, def])),
        background: false,
        calls: [],
        declined: new Set(),
      }

      this.running.set(turnId, turn)

      const stream = runEngine(
        profile,
        { ai: this.env.AI, gatewayId: this.env.AI_GATEWAY_ID },
        {
          model: bot.model,
          input,
          ...(apiKey ? { apiKey } : {}),
          metadata: { userId: owner.userId, botId: String(owner.botId), turnId: String(turnId) },
          tools,
          runTool: (call) => this.runTool(turn, call),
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
      this.running.delete(turnId)
      endTurn(this.ctx.storage, turnId, outcome, Date.now())
    }
  }
}
