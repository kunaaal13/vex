import { pickHandoverFiles } from "@vex/core/attachments/handover"
import { MAX_ATTACHMENTS } from "@vex/core/attachments/schema"
import { botAgentName, parseBotAgentName } from "@vex/core/auth/access"
import { BOT_PAUSED_NOTE } from "@vex/core/bots/schema"
import { BotAnswerInput, BotRequestInput } from "@vex/core/chat/delegation-schema"
import type { ToolCallOutcome, ToolCallRequest } from "@vex/core/engines/engine"
import {
  answersMessage,
  blockedText,
  DELEGATION_BUSY_RETRY_SECONDS,
  DELEGATION_DEADLINE_MS,
  type DelegationAnswer,
  GAVE_UP_TEXT,
  requestText,
  sentText,
} from "@vex/core/tools/delegation"
import { hasKey, isArray, isString } from "@vex/core/utils/guards"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import { openTurnOf, threadExists } from "@vex/server/chat/thread-store"
import { BotRequestRow, DelegationRow } from "@vex/server/database/bot-agent"
import { getAgentByName } from "agents/routing"

import { withAttachmentPins } from "../../attachment-pins"
import { storedAttachments } from "../conversation/chats"
import type { BotHost, ScheduledPayloads } from "../host"
import { botPaused } from "../paused"
import type { BackgroundTurn, BackgroundTurnInput, TurnTools } from "../types"
import { botThread, chatFiles, turnShares } from "./bots"
import { claimPreparedRelay, relayAtDeadline } from "./delegation-relay-store"
import { startDelegationOnce } from "./delegation-start"

/**
 * Async delegation between one user's bots. `message_bot` stores a task and hands it over
 * (`askBot`); the other bot answers in its own background turn (`runBotRequest`) and sends the
 * answer back (`botAnswer`). Once every task an asking turn sent has ended, their answers go into
 * the asking chat as one new message and the bot carries on (`relayDelegations`). A bot that passes
 * work on holds its own answer until the answers it waits on come back.
 */

// Delay after each delivery attempt, including the last cleanup wake if its result is lost.
const ANSWER_RETRY_DELAY_MS = [5_000, 30_000, 120_000]

/** `message_bot`: hands a task to another bot and returns at once with its task id. */
export async function askBot(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): Promise<ToolCallOutcome> {
  const target = hasKey(call.input, "bot") && isString(call.input.bot) ? call.input.bot : ""

  const message =
    hasKey(call.input, "message") && isString(call.input.message) ? call.input.message : ""

  const wanted =
    hasKey(call.input, "files") && isArray(call.input.files)
      ? call.input.files.filter(isString)
      : []

  const handover = pickHandoverFiles(chatFiles(host, turn.threadId), wanted)

  if ("error" in handover) return { ok: false, output: handover.error }

  const hub = await getAgentByName(host.env.USER_HUB, turn.userId)

  turn.stop.signal.throwIfAborted()
  const bots = await hub.listBots()

  const to = bots.find(
    (bot) => bot.id !== turn.botId && bot.name.toLowerCase() === target.trim().toLowerCase(),
  )

  const from = bots.find((bot) => bot.id === turn.botId)

  if (!to || !from) {
    return {
      ok: false,
      output: `No other bot named ${target}. Bots: ${bots.map((bot) => bot.name).join(", ")}`,
    }
  }

  // A paused bot takes no work from other bots; the user turned its background work off.
  if (to.paused) {
    return {
      ok: false,
      output: `${to.name} is paused by the user and takes no tasks until it is resumed. Do it yourself or tell the user.`,
    }
  }

  const taskId = `${turn.turnId}:${call.callId}`
  const outcome = await startDelegationOnce(turn.stop.signal, {
    recorded: () => host.sql`SELECT 1 FROM delegations WHERE task_id = ${taskId}`.length > 0,
    recipient: () => getAgentByName(host.env.BOT_AGENT, botAgentName(turn.userId, to.id)),
    scheduleExpiry: (now) =>
      host.schedule(new Date(now + DELEGATION_DEADLINE_MS), "expireDelegation", { taskId }),
    record: (now) => {
      const [added] = host.sql`INSERT OR IGNORE INTO delegations
        (task_id, thread_id, turn_id, to_bot_id, to_name, hops, background, answering, created_at)
        VALUES (${taskId}, ${turn.threadId}, ${turn.turnId}, ${to.id}, ${to.name}, ${turn.hops + 1},
          ${turn.background ? 1 : 0}, ${answeringRequest(host, turn.turnId)}, ${now})
        RETURNING task_id`

      return added !== undefined
    },
    send: (other) =>
      other.botRequest({
        from: { id: from.id, name: from.name },
        taskId,
        text: message,
        hops: turn.hops + 1,
        attachments: handover.files,
      }),
  })

  if (outcome === "already_tracked")
    return { ok: true, output: `Task ${taskId} was already recorded and was not sent again.` }

  if (outcome === "unconfirmed")
    return {
      ok: false,
      output: `Could not confirm that ${to.name} received task ${taskId}. It may still run. Do not submit it again; wait for the answer or deadline.`,
    }

  return { ok: true, output: sentText(to.name, taskId) }
}

/**
 * Another bot hands this one a task (DO RPC). It is stored and answered by `runBotRequest` in the
 * "Bot · <name>" chat, one request at a time; a repeat of the same task is ignored.
 */
export async function botRequest(host: BotHost, input: BotRequestInput): Promise<void> {
  const { from, taskId, text, hops, attachments } = BotRequestInput.parse(input)
  const owner = parseBotAgentName(host.name)
  const id = `${from.id}:${taskId}`

  if (!owner) throw new Error("This bot cannot take files")

  const existing = requestOf(host, id)

  if (existing) {
    // The first receipt may have committed the row but failed to schedule it.
    if (existing.status === "waiting") await host.schedule(new Date(), "runBotRequest", { id })

    return
  }

  return withAttachmentPins(host.env, owner.userId, attachments, async (stored) => {
    const files = stored.length > 0 ? JSON.stringify(stored) : null

    const [added] = host.sql<{ id: string }>`INSERT OR IGNORE INTO bot_requests
    (id, from_bot_id, from_name, task_id, text, attachments, hops, created_at)
    VALUES (${id}, ${from.id}, ${from.name}, ${taskId}, ${text}, ${files}, ${hops}, ${Date.now()})
    RETURNING id`

    if (added || requestOf(host, id)?.status === "waiting")
      await host.schedule(new Date(), "runBotRequest", { id })
  })
}

/** Scheduled: answers one waiting request in a background turn, or tries again when its chat is busy. */
export async function runBotRequest(host: BotHost, payload: { id: string }): Promise<void> {
  const request = requestOf(host, payload.id)

  if (!request) return

  if (request.status === "done") {
    await deliverAnswer(host, request)

    return
  }

  if (request.status !== "waiting") return

  // Paused after the task arrived: the asking bot hears so instead of waiting for the deadline.
  if (await botPaused(host)) {
    await sendAnswer(host, request, {
      outcome: "blocked",
      text: blockedText(BOT_PAUSED_NOTE, "Ask me again once the user resumes me."),
      files: [],
    })

    return
  }

  if (requestOf(host, request.id)?.status !== "waiting") return

  const threadId = botThread(host, request.from_name)

  if (host.state.pendingClosures.has(threadId) || openTurnOf(host.storage, threadId)) {
    await retryLater(host, "runBotRequest", { id: request.id })

    return
  }

  const clientId = `botreq:${request.id}`
  const files = await storedAttachments(host, queuedAttachments(request.attachments))

  // Pause and attachment checks can interleave with another scheduled copy of this request.
  // Only the callback that transitions the waiting row may act or settle its outcome.
  const [claimed] = host.sql<{ id: string }>`UPDATE bot_requests
    SET status = 'running', client_id = ${clientId}
    WHERE id = ${request.id} AND status = 'waiting' RETURNING id`

  if (!claimed) return

  const run = await host.backgroundTurn({
    threadId,
    text: requestText(request.from_name, request.text),
    clientId,
    attachments: files,
    label: `Bot · ${request.from_name}`,
    hops: request.hops,
    watched: true,
    // The asking bot reports back to the user; this one stays quiet.
    quiet: () => true,
  })

  if (run.status === "busy") {
    const [released] = host.sql<{ id: string }>`UPDATE bot_requests
      SET status = 'waiting', client_id = NULL
      WHERE id = ${request.id} AND status = 'running' AND client_id = ${clientId} RETURNING id`

    if (released) await retryLater(host, "runBotRequest", { id: request.id })

    return
  }

  await settleRequest(host, request.id, clientId, run)
}

/**
 * An answer to a task this bot handed out (DO RPC). The relay is scheduled, not awaited, so the
 * answering bot is not held up by the turn the answers start here.
 */
export async function botAnswer(host: BotHost, input: BotAnswerInput): Promise<void> {
  const { taskId, fromBotId, outcome, text, files } = BotAnswerInput.parse(input)
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error("This bot cannot take files")

  const [pending] = host.sql`SELECT 1 FROM delegations
    WHERE task_id = ${taskId} AND to_bot_id = ${fromBotId} AND status = 'pending'`

  if (!pending) return

  return withAttachmentPins(host.env, owner.userId, files, async (stored) => {
    const [task] = host.sql<{ turn_id: number }>`UPDATE delegations
    SET status = ${outcome}, answer = ${text},
      files = ${stored.length > 0 ? JSON.stringify(stored) : null}, answered_at = ${Date.now()}
    WHERE task_id = ${taskId} AND to_bot_id = ${fromBotId} AND status = 'pending'
    RETURNING turn_id`

    if (task) await host.schedule(new Date(), "relayDelegations", { turnId: task.turn_id })
  })
}

/** At the deadline, finish unanswered tasks or recover a missed relay of an existing answer. */
export async function expireDelegation(host: BotHost, payload: { taskId: string }): Promise<void> {
  const turnId = relayAtDeadline(
    host.storage,
    payload.taskId,
    Date.now(),
    blockedText("No answer within 6 hours.", "Check the other bot's chat before asking again."),
  )

  if (turnId !== null) await relayDelegations(host, { turnId })
}

/**
 * Once every task one turn handed out has ended, posts their answers in that chat as one message
 * and runs a turn on it (scheduled again while the chat is busy). When the asking turn was itself
 * answering another bot, that answer now comes from this turn.
 */
export async function relayDelegations(host: BotHost, payload: { turnId: number }): Promise<void> {
  const tasks = DelegationRow.array().parse(host.sql`
    SELECT * FROM delegations WHERE turn_id = ${payload.turnId} AND relayed_at IS NULL
    ORDER BY created_at, task_id`)

  const [first] = tasks

  if (!first || tasks.some((task) => task.status === "pending")) return

  if (!threadExists(host.storage, first.thread_id)) {
    host.sql`UPDATE delegations SET relayed_at = ${Date.now()} WHERE turn_id = ${payload.turnId}`

    return
  }

  if (openTurnOf(host.storage, first.thread_id)) {
    await retryLater(host, "relayDelegations", payload)

    return
  }

  const answers: DelegationAnswer[] = tasks.map((task) => ({
    taskId: task.task_id,
    botName: task.to_name,
    outcome: task.status === "blocked" ? "blocked" : "answered",
    text: task.answer ?? "",
  }))

  const owner = parseBotAgentName(host.name)
  const refs = tasks.flatMap((task) => queuedAttachments(task.files)).slice(0, MAX_ATTACHMENTS)

  if (!owner) throw new Error("This bot cannot take files")

  return withAttachmentPins(host.env, owner.userId, refs, async (files) => {
    if (
      openTurnOf(host.storage, first.thread_id) ||
      host.state.pendingClosures.has(first.thread_id)
    ) {
      await retryLater(host, "relayDelegations", payload)

      return
    }

    const clientId = `relay:${payload.turnId}`
    const answering = first.answering
    const stamp = Date.now()
    const claim = claimPreparedRelay(
      host.storage,
      payload.turnId,
      new Set(tasks.map((task) => task.task_id)),
      stamp,
    )

    if (claim === "changed") {
      await retryLater(host, "relayDelegations", payload)

      return
    }

    if (claim !== "claimed") return

    if (answering) {
      host.sql`UPDATE bot_requests SET status = 'running', client_id = ${clientId}
      WHERE id = ${answering} AND status = 'held'`
    }

    const names = [...new Set(tasks.map((task) => task.to_name))].join(", ")

    const turn: BackgroundTurnInput = {
      threadId: first.thread_id,
      text: answersMessage(answers),
      clientId,
      attachments: files,
      label: `Answer from ${names}`,
      hops: Math.max(...tasks.map((task) => task.hops)),
      // A chat the user was in can open approval cards; a routine's or another bot's cannot.
      interactive: first.background === 0,
      watched: answering !== null,
    }

    if (answering) turn.quiet = () => true

    const run = await host.backgroundTurn(turn)

    if (run.status === "busy") {
      host.sql`UPDATE delegations SET relayed_at = NULL
        WHERE turn_id = ${payload.turnId} AND relayed_at = ${stamp}`

      if (answering)
        host.sql`UPDATE bot_requests SET status = 'held'
          WHERE id = ${answering} AND status = 'running' AND client_id = ${clientId}`

      await retryLater(host, "relayDelegations", payload)

      return
    }

    if (answering) await settleRequest(host, answering, clientId, run)
  })
}

/**
 * Start-up: a request whose turn a restart cut off ends as blocked, so the asking bot is not left
 * waiting. Waiting and held requests carry on; completed answers resume their receipt checks.
 */
export function repairBotRequests(host: BotHost): void {
  const cut = BotRequestRow.array().parse(host.sql`
    SELECT * FROM bot_requests WHERE status = 'running'`)
  const undelivered = BotRequestRow.array().parse(host.sql`
    SELECT * FROM bot_requests WHERE status = 'done' AND answer_payload IS NOT NULL`)

  for (const request of cut) {
    host.waitUntil(
      sendAnswer(host, request, {
        outcome: "blocked",
        text: blockedText("My turn was cut off by a restart.", "Ask me again."),
        files: [],
      }),
    )
  }

  for (const request of undelivered) host.waitUntil(deliverAnswer(host, request))
}

/**
 * After a turn that answered a request: holds the answer when the turn handed work on (the answers
 * it waits on bring a later turn), otherwise sends the reply back as the answer.
 */
async function settleRequest(
  host: BotHost,
  requestId: string,
  clientId: string,
  run: BackgroundTurn,
): Promise<void> {
  const request = requestOf(host, requestId)

  if (!request || request.status !== "running" || request.client_id !== clientId) return

  if (run.status === "stop_unconfirmed") {
    await sendAnswer(host, request, {
      outcome: "blocked",
      text: blockedText(run.reply, "Check the original turn before trying again."),
      files: [],
    })

    return
  }

  if (run.status !== "ran") {
    await sendAnswer(host, request, {
      outcome: "blocked",
      text: blockedText("My turn for this did not run.", "Ask me again."),
      files: [],
    })

    return
  }

  const [handedOn] = host.sql<{ n: number }>`
    SELECT COUNT(*) AS n FROM delegations WHERE turn_id = ${run.turnId}`

  if ((handedOn?.n ?? 0) > 0) {
    host.sql`UPDATE bot_requests SET status = 'held'
      WHERE id = ${requestId} AND status = 'running' AND client_id = ${clientId}`

    return
  }

  const [ended] = host.sql<{ outcome: string | null; error: string | null }>`
    SELECT t.outcome AS outcome,
      (SELECT json_extract(payload, '$.message') FROM events
        WHERE turn_id = t.id AND type = 'error' ORDER BY seq DESC LIMIT 1) AS error
    FROM turns t WHERE t.id = ${run.turnId}`

  const reply = run.reply.trim()
  const failed = ended?.outcome !== "done" || reply === GAVE_UP_TEXT || reply === ""

  const text = failed
    ? blockedText(
        reply || `My turn failed: ${ended?.error ?? "no reply"}.`,
        "Ask me again, or ask me directly in my own chat.",
      )
    : reply

  await sendAnswer(host, request, {
    outcome: failed ? "blocked" : "answered",
    text,
    files: turnShares(host, run.turnId).files.slice(0, MAX_ATTACHMENTS),
  })
}

/** Commits the finished request and pending answer together before attempting delivery. */
async function sendAnswer(
  host: BotHost,
  request: BotRequestRow,
  answer: Pick<BotAnswerInput, "outcome" | "text" | "files">,
): Promise<void> {
  const owner = parseBotAgentName(host.name)

  if (!owner) return

  const payload = JSON.stringify({ ...answer, taskId: request.task_id, fromBotId: owner.botId })
  const [settled] = host.sql`UPDATE bot_requests
    SET status = 'done', answer_payload = ${payload}, answer_due_at = ${Date.now()}
    WHERE id = ${request.id} AND status = ${request.status} AND client_id IS ${request.client_id}
    RETURNING *`

  if (settled) await deliverAnswer(host, BotRequestRow.parse(settled))
}

/** Retries only the same terminal answer, never the agent turn. The requester deduplicates by task. */
async function deliverAnswer(host: BotHost, request: BotRequestRow): Promise<void> {
  const { id, answer_payload: payload, answer_due_at: due, answer_attempts: attempts } = request

  if (payload === null || due === null) return

  const now = Date.now()
  const deadline = request.created_at + DELEGATION_DEADLINE_MS
  const owner = parseBotAgentName(host.name)
  const delay = ANSWER_RETRY_DELAY_MS[attempts]

  if (!owner || deadline <= now || delay === undefined) {
    clearAnswer(host, id)

    return
  }

  if (due > now) {
    await scheduleAnswer(host, id, due)

    return
  }

  const next = Math.min(deadline, now + delay)
  const [claimed] = host.sql`UPDATE bot_requests SET answer_attempts = answer_attempts + 1,
    answer_due_at = ${next} WHERE id = ${id} AND status = 'done' AND answer_payload IS NOT NULL
      AND answer_attempts = ${attempts} AND answer_due_at = ${due} RETURNING id`

  if (!claimed) return

  const armed = await scheduleAnswer(host, id, next)

  try {
    const answer = BotAnswerInput.parse(JSON.parse(payload))
    const asker = await getAgentByName(
      host.env.BOT_AGENT,
      botAgentName(owner.userId, request.from_bot_id),
    )

    if (Date.now() < deadline) await asker.botAnswer(answer)

    clearAnswer(host, id)
  } catch {
    // Receipt can be lost even after the requester accepted the answer. Retry this exact payload.
    if (!armed) await scheduleAnswer(host, id, next)
  }
}

function clearAnswer(host: BotHost, id: string): void {
  host.sql`UPDATE bot_requests SET answer_payload = NULL, answer_due_at = NULL WHERE id = ${id}`
}

async function scheduleAnswer(host: BotHost, id: string, when: number): Promise<boolean> {
  try {
    await host.schedule(new Date(when), "runBotRequest", { id })

    return true
  } catch {
    console.warn("Could not schedule a delegation answer receipt check")

    return false
  }
}

/** The request the given turn is answering, if any: matched by the turn's message client id. */
function answeringRequest(host: BotHost, turnId: number): string | null {
  const [message] = host.sql<{ client_id: string | null }>`
    SELECT client_id FROM events WHERE turn_id = ${turnId} AND type = 'user_msg' LIMIT 1`

  // A watched turn's second try carries the first one's id plus ":retry".
  const clientId = message?.client_id?.replace(/:retry$/, "") ?? null

  if (!clientId) return null

  const [request] = host.sql<{ id: string }>`
    SELECT id FROM bot_requests WHERE client_id = ${clientId} AND status = 'running'`

  return request?.id ?? null
}

function requestOf(host: BotHost, id: string): BotRequestRow | null {
  const [row] = host.sql`SELECT * FROM bot_requests WHERE id = ${id}`

  return row ? BotRequestRow.parse(row) : null
}

function retryLater<Callback extends "runBotRequest" | "relayDelegations">(
  host: BotHost,
  callback: Callback,
  payload: ScheduledPayloads[Callback],
): Promise<void> {
  return host.schedule(DELEGATION_BUSY_RETRY_SECONDS, callback, payload)
}
