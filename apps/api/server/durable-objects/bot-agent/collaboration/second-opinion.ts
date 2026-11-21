import { botAgentName, parseBotAgentName } from "@vex/core/auth/access"
import type { Bot } from "@vex/core/bots/schema"
import { transcriptForCli, workSteps } from "@vex/core/chat/context"
import { type LogEvent, MAX_MESSAGE_LENGTH } from "@vex/core/chat/events"
import { ThreadIdInput } from "@vex/core/chat/schema"
import {
  canContinue,
  conclusionsPrompt,
  fallbackConclusions,
  guestBrief,
  guestModelLabel,
  MAX_OPINION_ROUNDS,
  nextOpinion,
  OPENING,
  type OpinionEvent,
  type OpinionState,
} from "@vex/core/chat/second-opinion"
import {
  type GuestOpinion,
  GuestOpinionInput,
  type MessageSpeaker,
  OpinionGuest,
  type SecondOpinion,
  StartSecondOpinionInput,
} from "@vex/core/chat/second-opinion-schema"
import { engineById } from "@vex/core/engines/catalog"
import { type ServerMessage } from "@vex/core/protocol/bot-socket"
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, isString } from "@vex/core/utils/guards"
import { workersAiText } from "@vex/engines/summary-gen"
import { appendEvent } from "@vex/server/chat/event-store"
import { threadMessages, threadToolEvents, turnOfClientId } from "@vex/server/chat/history-store"
import { endTurn, openTurnOf, startTurn } from "@vex/server/chat/thread-store"
import { SecondOpinionRow } from "@vex/server/database/bot-agent"
import { getAgentByName } from "agents"

import { compactedOf } from "../conversation/chats"
import { append, publish, publishThreads } from "../conversation/events"
import type { BotHost } from "../host"
import { namedThread } from "./bots"
import { answerGuestRound } from "./guest-round"

/**
 * Second opinion. Host side: a chat's guest answers once per round (`runSecondOpinion`, scheduled),
 * its answer joins the chat as a message with the guest as speaker, and the host answers it as a
 * normal chat turn; then the user continues or closes, and closing posts the conclusions. Guest
 * side (`guestOpinion`): a read-only background turn in "Second opinion · <host>".
 */

/** How long a guest's answer waits for a busy chat before trying to post again (seconds). */
const BUSY_RETRY_SECONDS = 15

/** The chat's open second opinion, as the composer strip shows it; null when none. */
export function secondOpinionState(host: BotHost, input: ThreadIdInput): SecondOpinion | null {
  const { threadId } = ThreadIdInput.parse(input)
  const row = openRow(host, threadId)

  return row ? viewOf(row) : null
}

/**
 * Starts a second opinion in a chat: the guest answers its first round in the background. Refused
 * while a reply runs, while another second opinion is open in the chat, or when the guest is this
 * same bot on its own engine and model.
 */
export async function startSecondOpinion(
  host: BotHost,
  input: StartSecondOpinionInput,
): Promise<SecondOpinion> {
  const { threadId, guestBotId, engineId, model, question } = StartSecondOpinionInput.parse(input)
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  if (openTurnOf(host.storage, threadId)) {
    throw new Error("Wait for the reply to finish, then ask for a second opinion.")
  }

  if (openRow(host, threadId)) throw new Error("This chat already has a second opinion open.")

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
  const guestBot = await hub.getBot(guestBotId)

  if (guestBot?.kind !== "bot") throw new Error("Pick one of your bots as the guest.")

  const own = engineId === null || (engineId === guestBot.engineId && model === guestBot.model)

  if (guestBotId === owner.botId && own) {
    throw new Error(`Pick another bot, or another engine or model for ${guestBot.name}.`)
  }

  const guest = guestOf(guestBot, own ? null : engineId, own ? null : model)
  const now = Date.now()

  const [row] = host.sql<{ id: number }>`INSERT INTO second_opinions
    (thread_id, guest, guest_engine, guest_model, question, phase, round, attempt, created_at)
    VALUES (${threadId}, ${JSON.stringify(guest)}, ${own ? null : engineId},
      ${own ? null : model}, ${question}, ${OPENING.phase}, ${OPENING.round}, 0, ${now})
    RETURNING id`

  if (!row) throw new Error("Could not start the second opinion")

  publishOpinion(host, threadId)
  await host.schedule(new Date(), "runSecondOpinion", { id: row.id })

  const started = rowById(host, row.id)

  if (!started) throw new Error("Could not start the second opinion")

  return viewOf(started)
}

/** Another round, or the same round again after the guest's answer failed. */
export async function continueSecondOpinion(host: BotHost, input: ThreadIdInput): Promise<void> {
  const { threadId } = ThreadIdInput.parse(input)
  const row = openRow(host, threadId)

  if (!row) throw new Error("No second opinion is open in this chat.")

  if (openTurnOf(host.storage, threadId)) {
    throw new Error("Wait for the reply to finish, then continue.")
  }

  if (!move(host, row, { type: "continue" })) {
    throw new Error(`The second opinion ran its ${MAX_OPINION_ROUNDS} rounds. Close it.`)
  }

  host.sql`UPDATE second_opinions SET attempt = attempt + 1 WHERE id = ${row.id}`
  publishOpinion(host, threadId)
  await host.schedule(new Date(), "runSecondOpinion", { id: row.id })
}

/** Closes the chat's second opinion; its conclusions follow in the chat. */
export async function closeSecondOpinion(host: BotHost, input: ThreadIdInput): Promise<void> {
  const { threadId } = ThreadIdInput.parse(input)
  const row = openRow(host, threadId)

  if (!row || !move(host, row, { type: "close" })) return

  publishOpinion(host, threadId)
  await host.schedule(new Date(), "runSecondOpinion", { id: row.id })
}

/**
 * Scheduled: the step a second opinion is waiting on: the guest's answer, or its conclusions. The
 * step runs on after this alarm returns, so a guest's whole turn (and the host's answer to it)
 * never holds up the bot's other schedules. A replayed step is harmless: the guest answers a
 * round it already has with `running` or its answer, and each post checks its client id first.
 */
export function runSecondOpinion(host: BotHost, payload: { id: number }): void {
  const row = rowById(host, payload.id)

  if (!row) return

  host.waitUntil(
    stepOpinion(host, row).catch(() => {
      console.warn("A second opinion's step failed.")
    }),
  )
}

/** The guest's answer, or the conclusions, whichever the row waits on. */
async function stepOpinion(host: BotHost, row: SecondOpinionRow): Promise<void> {
  if (row.phase === "guest") await askGuest(host, row)

  if (row.phase === "closing") await conclude(host, row)
}

/**
 * A restart cut off whatever ran: a guest answer already in hand is posted, one still coming is
 * lost (Continue asks again), a host reply stands, and closing carries on.
 */
export async function repairSecondOpinions(host: BotHost): Promise<void> {
  const rows = host.sql`SELECT * FROM second_opinions WHERE phase != 'closed'`

  for (const raw of rows) {
    const row = SecondOpinionRow.parse(raw)

    if (row.phase === "closing" || (row.phase === "guest" && row.reply !== null)) {
      await host.schedule(new Date(), "runSecondOpinion", { id: row.id })

      continue
    }

    if (move(host, row, { type: "restarted" })) publishOpinion(host, row.thread_id)
  }
}

/** Asks the guest for this round's answer (unless it is in hand already), then posts it. */
async function askGuest(host: BotHost, row: SecondOpinionRow): Promise<void> {
  if (row.reply === null) {
    const answer = await answerOf(host, row)
    const now = rowById(host, row.id)

    // Closed, or asked again, while the guest was answering: this answer is no longer wanted.
    if (now?.phase !== "guest" || now.round !== row.round || now.attempt !== row.attempt) return

    if (hasKey(answer, "running")) return

    if (!isString(answer)) {
      if (move(host, now, { type: "guest_failed", reason: answer.failed.slice(0, 500) })) {
        publishOpinion(host, row.thread_id)
      }

      return
    }

    host.sql`UPDATE second_opinions SET reply = ${answer} WHERE id = ${row.id}`
  }

  await postGuestAnswer(host, row.id)
}

/** The guest's answer to this round, or why it did not come. */
async function answerOf(
  host: BotHost,
  row: SecondOpinionRow,
): Promise<string | { failed: string } | { running: true }> {
  try {
    const opinion = await callGuest(host, row)

    // Asked twice (a replayed step): the first ask is still waiting on the answer and posts it.
    if (opinion.running) return { running: true }

    return opinion.text.trim() || "The guest gave no answer."
  } catch (cause) {
    return { failed: errorMessage(cause, "The guest could not answer.") }
  }
}

/** The guest's brief for this round, sent to its bot (this one when it is its own guest). */
async function callGuest(host: BotHost, row: SecondOpinionRow): Promise<GuestOpinion> {
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  const hostName = (await hostNameOf(host)) ?? "the bot"
  const guest = OpinionGuest.parse(JSON.parse(row.guest))
  const history = threadMessages(host.storage, row.thread_id)

  const transcript =
    row.round === 1
      ? // The work steps too: without them the guest cannot tell a view was shown or a file changed.
        transcriptForCli(
          history,
          workSteps(threadToolEvents(host.storage, row.thread_id)),
          compactedOf(host, row.thread_id),
          {
            assistant: hostName,
            readMore: false,
          },
        )
      : ""

  const input: GuestOpinionInput = {
    hostBotId: owner.botId,
    hostName,
    opinionId: row.id,
    round: row.round,
    attempt: row.attempt,
    engineId: row.guest_engine,
    model: row.guest_model,
    text: guestBrief({
      hostName,
      guestName: guest.name,
      round: row.round,
      question: row.question,
      transcript,
      since: history.filter((message) => message.firstSeq > row.seen_seq),
    }),
  }

  if (guest.botId === owner.botId) return guestOpinion(host, input)

  const other = await getAgentByName(host.env.BOT_AGENT, botAgentName(owner.userId, guest.botId))

  return other.guestOpinion(input)
}

/**
 * Posts the guest's answer in the chat and lets the host answer it as a chat turn. A busy chat
 * (the user's own message running) tries again shortly; the answer waits in the row.
 */
async function postGuestAnswer(host: BotHost, id: number): Promise<void> {
  const row = rowById(host, id)

  if (row?.phase !== "guest" || row.reply === null) return

  if (openTurnOf(host.storage, row.thread_id)) {
    await host.schedule(BUSY_RETRY_SECONDS, "runSecondOpinion", { id })

    return
  }

  const guest = OpinionGuest.parse(JSON.parse(row.guest))
  const clientId = `opinion:${row.id}:${row.round}:${row.attempt}`

  if (turnOfClientId(host.storage, clientId) !== null) return

  const speaker: MessageSpeaker = { kind: "guest", ...guest, round: row.round }

  if (row.round === 1 && row.question) speaker.question = row.question

  const turnId = startTurn(host.storage, row.thread_id, Date.now())

  const message: Extract<LogEvent, { type: "user_msg" }> = {
    type: "user_msg",
    text: row.reply.slice(0, MAX_MESSAGE_LENGTH),
    clientId,
    speaker,
    origin: "synthetic",
  }

  const posted = append(host, row.thread_id, turnId, message)

  host.sql`UPDATE second_opinions SET reply = NULL, seen_seq = ${posted.seq} WHERE id = ${id}`
  move(host, row, { type: "guest_answered" })
  publishThreads(host)
  publishOpinion(host, row.thread_id)

  await host.runTurn(row.thread_id, turnId)

  const after = rowById(host, id)

  if (after && move(host, after, { type: "host_answered" })) publishOpinion(host, row.thread_id)
}

/**
 * Closes the second opinion with its conclusions: a short summary of the exchange (Workers AI),
 * or the host's last word when that fails, posted in the chat as information. Nothing is posted
 * when the guest never answered. Waits for a running reply to finish.
 */
async function conclude(host: BotHost, row: SecondOpinionRow): Promise<void> {
  if (openTurnOf(host.storage, row.thread_id)) {
    await host.schedule(BUSY_RETRY_SECONDS, "runSecondOpinion", { id: row.id })

    return
  }

  const clientId = `opinion:${row.id}:conclusions`
  const guest = OpinionGuest.parse(JSON.parse(row.guest))
  const exchange = threadMessages(host.storage, row.thread_id).filter(
    (message) => message.firstSeq >= firstGuestSeq(host, row),
  )
  const hostName = (await hostNameOf(host)) ?? "The bot"
  const prompt = conclusionsPrompt(hostName, guest.name, exchange)

  const text =
    prompt === null
      ? null
      : await workersAiText({ ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID }, prompt, {
          purpose: "second-opinion-conclusions",
          maxOutputTokens: 600,
        }).catch(() => "")

  const conclusions = text || (prompt === null ? null : fallbackConclusions(hostName, exchange))

  const current = rowById(host, row.id)

  // Posted by an earlier run that a restart cut off before the row was closed.
  if (current?.phase !== "closing") return

  if (conclusions && turnOfClientId(host.storage, clientId) === null) {
    postConclusions(host, row.thread_id, clientId, guest.name, conclusions)
  }

  move(host, current, { type: "concluded" })
  host.sql`UPDATE second_opinions SET closed_at = ${Date.now()} WHERE id = ${row.id}`
  publishOpinion(host, row.thread_id)
}

/** The conclusions as a message of their own turn, which ends at once: nothing answers them. */
function postConclusions(
  host: BotHost,
  threadId: number,
  clientId: string,
  guestName: string,
  text: string,
): void {
  const turnId = startTurn(host.storage, threadId, Date.now())

  append(host, threadId, turnId, {
    type: "user_msg",
    text: text.slice(0, MAX_MESSAGE_LENGTH),
    clientId,
    speaker: { kind: "conclusions", name: guestName },
    origin: "synthetic",
  })

  // Logged directly (not through `append`): nothing is running, so nothing waits for it.
  publish(
    host,
    appendEvent(host.storage, { threadId, turnId, event: { type: "done" }, at: Date.now() }),
  )
  endTurn(host.storage, turnId, "done", Date.now())
  publishThreads(host)
}

/** The seq of the guest's first answer in this second opinion; past the log when none. */
function firstGuestSeq(host: BotHost, row: SecondOpinionRow): number {
  const [first] = host.sql<{ seq: number }>`SELECT MIN(seq) AS seq FROM events
    WHERE thread_id = ${row.thread_id} AND type = 'user_msg'
      AND client_id LIKE ${`opinion:${row.id}:%`}`

  return first?.seq ?? Number.MAX_SAFE_INTEGER
}

async function hostNameOf(host: BotHost): Promise<string | null> {
  const owner = parseBotAgentName(host.name)

  if (!owner) return null

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

  return (await hub.getBot(owner.botId))?.name ?? null
}

/**
 * Guest side (DO RPC from the host bot, or a direct call when a bot is its own guest): answers one
 * round as a read-only background turn in "Second opinion · <host>", on the engine and model asked
 * for. Throws when the turn could not run or failed, so the host shows why.
 */
export async function guestOpinion(host: BotHost, input: GuestOpinionInput): Promise<GuestOpinion> {
  const { hostBotId, hostName, opinionId, round, attempt, engineId, model, text } =
    GuestOpinionInput.parse(input)

  const threadId = namedThread(host, `Second opinion · ${hostName}`)
  const engine = engineId !== null && model !== null ? { engineId, model } : null
  const clientId = `opinion:${hostBotId}:${opinionId}:${round}:${attempt}`

  return answerGuestRound(host, { threadId, clientId, text, engine })
}

/** The guest as the chat shows it, with the engine and model it answers on. */
function guestOf(bot: Bot, engineId: string | null, model: string | null): OpinionGuest {
  const profile = engineById(engineId ?? bot.engineId)
  const engine = profile?.label.split(" (")[0] ?? engineId ?? bot.engineId

  return {
    botId: bot.id,
    name: bot.name,
    avatar: bot.avatar,
    model: guestModelLabel(engine, model ?? bot.model).slice(0, 200),
  }
}

/** Applies one event to the row; false (and nothing written) when it does not apply now. */
function move(host: BotHost, row: SecondOpinionRow, event: OpinionEvent): boolean {
  const next = nextOpinion(stateOf(row), event)

  if (!next) return false

  host.sql`UPDATE second_opinions
    SET phase = ${next.phase}, round = ${next.round}, failed = ${next.failed}
    WHERE id = ${row.id}`

  return true
}

const stateOf = (row: SecondOpinionRow): OpinionState => ({
  phase: row.phase,
  round: row.round,
  failed: row.failed,
})

function viewOf(row: SecondOpinionRow): SecondOpinion {
  return {
    id: row.id,
    threadId: row.thread_id,
    guest: OpinionGuest.parse(JSON.parse(row.guest)),
    round: row.round,
    maxRounds: MAX_OPINION_ROUNDS,
    phase: row.phase,
    failed: row.failed,
    canContinue: canContinue(stateOf(row)),
  }
}

function rowById(host: BotHost, id: number): SecondOpinionRow | null {
  const [row] = host.sql`SELECT * FROM second_opinions WHERE id = ${id}`

  return row ? SecondOpinionRow.parse(row) : null
}

/** The chat's second opinion that is not closed yet, if any. */
function openRow(host: BotHost, threadId: number): SecondOpinionRow | null {
  const [row] = host.sql`SELECT * FROM second_opinions
    WHERE thread_id = ${threadId} AND phase != 'closed' ORDER BY id DESC LIMIT 1`

  return row ? SecondOpinionRow.parse(row) : null
}

/** Tells the chat's open pages where its second opinion stands. */
function publishOpinion(host: BotHost, threadId: number): void {
  const row = openRow(host, threadId)
  const message: ServerMessage = { type: "opinion", threadId, opinion: row ? viewOf(row) : null }

  host.broadcast(JSON.stringify(message))
}
