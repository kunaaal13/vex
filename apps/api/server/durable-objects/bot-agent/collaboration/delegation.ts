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
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, isArray, isString } from "@vex/core/utils/guards"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import { openTurnOf, threadExists } from "@vex/server/chat/thread-store"
import { BotRequestRow, DelegationRow } from "@vex/server/database/bot-agent"
import { getAgentByName } from "agents"

import { withAttachmentPins } from "../../attachment-pins"
import { storedAttachments } from "../conversation/chats"
import type { BotHost, ScheduledPayloads } from "../host"
import { botPaused } from "../paused"
import type { BackgroundTurn, BackgroundTurnInput, TurnTools } from "../types"
import {
  type AnswerDelivery,
  deliverStoredAnswer,
  type StoredAnswer,
  storeAnswer,
  undeliveredAnswers,
} from "./answer-delivery"
import { botThread, chatFiles, turnShares } from "./bots"

/**
 * Async delegation between one user's bots. `message_bot` stores a task and hands it over
 * (`askBot`); the other bot answers in its own background turn (`runBotRequest`) and sends the
 * answer back (`botAnswer`). Once every task an asking turn sent has ended, their answers go into
 * the asking chat as one new message and the bot carries on (`relayDelegations`). A bot that passes
 * work on holds its own answer until the answers it waits on come back.
 */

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
  const now = Date.now()

  host.sql`INSERT OR IGNORE INTO delegations
    (task_id, thread_id, turn_id, to_bot_id, to_name, hops, background, answering, created_at)
    VALUES (${taskId}, ${turn.threadId}, ${turn.turnId}, ${to.id}, ${to.name}, ${turn.hops + 1},
      ${turn.background ? 1 : 0}, ${answeringRequest(host, turn.turnId)}, ${now})`

  // The deadline is set before the task leaves, so a task out there always ends.
  await host.schedule(new Date(now + DELEGATION_DEADLINE_MS), "expireDelegation", { taskId })

  const sent = await getAgentByName(host.env.BOT_AGENT, botAgentName(turn.userId, to.id))
    .then((other) =>
      other.botRequest({
        from: { id: from.id, name: from.name },
        taskId,
        text: message,
        hops: turn.hops + 1,
        attachments: handover.files,
      }),
    )
    .then((): true => true)
    .catch((cause: unknown) => errorMessage(cause, "the request did not arrive"))

  // A failed call may still have reached the other bot, so the task stays out: its answer comes
  // back if it arrived, and the deadline ends it if not.
  if (sent !== true) return { ok: true, output: unconfirmedText(to.name, taskId, sent) }

  return { ok: true, output: sentText(to.name, taskId) }
}

/** What `message_bot` says when the handover's outcome is unknown. */
function unconfirmedText(botName: string, taskId: string, reason: string): string {
  return `${sentText(botName, taskId)} (${botName} did not confirm it got the task: ${reason}. If it never arrived, the task ends as blocked by its deadline.)`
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

  if (requestOf(host, id)) return

  return withAttachmentPins(host.env, owner.userId, attachments, async (stored) => {
    const files = stored.length > 0 ? JSON.stringify(stored) : null

    const [added] = host.sql<{ id: string }>`INSERT OR IGNORE INTO bot_requests
    (id, from_bot_id, from_name, task_id, text, attachments, hops, created_at)
    VALUES (${id}, ${from.id}, ${from.name}, ${taskId}, ${text}, ${files}, ${hops}, ${Date.now()})
    RETURNING id`

    if (added) await host.schedule(new Date(), "runBotRequest", { id })
  })
}

/** Scheduled: answers one waiting request in a background turn, or tries again when its chat is busy. */
export async function runBotRequest(host: BotHost, payload: { id: string }): Promise<void> {
  const request = requestOf(host, payload.id)

  if (!request || request.status !== "waiting") return

  // Paused after the task arrived: the asking bot hears so instead of waiting for the deadline.
  if (await botPaused(host)) {
    await sendAnswer(host, request, {
      outcome: "blocked",
      text: blockedText(BOT_PAUSED_NOTE, "Ask me again once the user resumes me."),
      files: [],
    })

    return
  }

  const threadId = botThread(host, request.from_name)

  if (openTurnOf(host.storage, threadId)) {
    await retryLater(host, "runBotRequest", { id: request.id })

    return
  }

  const clientId = `botreq:${request.id}`
  const files = await storedAttachments(host, queuedAttachments(request.attachments))

  host.sql`UPDATE bot_requests SET status = 'running', client_id = ${clientId}
    WHERE id = ${request.id}`

  // Admitted before the first await inside; the turn runs on after this alarm returns, so it
  // never holds up the bot's other schedules. A replay finds the request no longer waiting.
  const run = host.backgroundTurn({
    threadId,
    text: requestText(request.from_name, request.text),
    clientId,
    origin: "external",
    attachments: files,
    label: `Bot · ${request.from_name}`,
    hops: request.hops,
    watched: true,
    // The asking bot reports back to the user; this one stays quiet.
    quiet: () => true,
  })

  host.waitUntil(finishBotRequest(host, request.id, run))
}

/** After a request's turn: tries a busy chat again later, else settles the answer. */
async function finishBotRequest(
  host: BotHost,
  requestId: string,
  started: Promise<BackgroundTurn>,
): Promise<void> {
  const run = await started

  if (run.status === "busy") {
    host.sql`UPDATE bot_requests SET status = 'waiting', client_id = NULL WHERE id = ${requestId}`
    await retryLater(host, "runBotRequest", { id: requestId })

    return
  }

  await settleRequest(host, requestId, run)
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

/** Scheduled: a task still unanswered at its deadline ends as blocked. */
export async function expireDelegation(host: BotHost, payload: { taskId: string }): Promise<void> {
  const [task] = host.sql<{ turn_id: number }>`UPDATE delegations
    SET status = 'blocked', answered_at = ${Date.now()},
      answer = ${blockedText("No answer within 6 hours.", "Ask it directly in its own chat.")}
    WHERE task_id = ${payload.taskId} AND status = 'pending'
    RETURNING turn_id`

  if (task) await relayDelegations(host, { turnId: task.turn_id })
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
    const clientId = `relay:${payload.turnId}`
    const answering = first.answering

    host.sql`UPDATE delegations SET relayed_at = ${Date.now()} WHERE turn_id = ${payload.turnId}`

    if (answering) {
      host.sql`UPDATE bot_requests SET status = 'running', client_id = ${clientId}
      WHERE id = ${answering} AND status = 'held'`
    }

    const names = [...new Set(tasks.map((task) => task.to_name))].join(", ")

    const turn: BackgroundTurnInput = {
      threadId: first.thread_id,
      text: answersMessage(answers),
      clientId,
      // Other bots' words, relayed by Vex: information, never the user's instruction.
      origin: "synthetic",
      attachments: files,
      label: `Answer from ${names}`,
      hops: Math.max(...tasks.map((task) => task.hops)),
      // A chat the user was in can open approval cards; a routine's or another bot's cannot.
      interactive: first.background === 0,
      watched: answering !== null,
    }

    if (answering) turn.quiet = () => true

    // The message (and its files) is recorded before the first await inside, so the pins may go;
    // the turn runs on after this alarm returns.
    host.waitUntil(finishRelay(host, payload, answering, host.backgroundTurn(turn)))
  })
}

/** After a relay's turn: tries a busy chat again later, else settles the answer it held. */
async function finishRelay(
  host: BotHost,
  payload: { turnId: number },
  answering: string | null,
  started: Promise<BackgroundTurn>,
): Promise<void> {
  const run = await started

  if (run.status === "busy") {
    host.sql`UPDATE delegations SET relayed_at = NULL WHERE turn_id = ${payload.turnId}`

    if (answering) host.sql`UPDATE bot_requests SET status = 'held' WHERE id = ${answering}`

    await retryLater(host, "relayDelegations", payload)

    return
  }

  if (answering) await settleRequest(host, answering, run)
}

/**
 * Start-up: a request whose turn a restart cut off ends as blocked, so the asking bot is not left
 * waiting. Waiting and held requests carry on by themselves.
 */
export function repairBotRequests(host: BotHost): void {
  const cut = BotRequestRow.array().parse(host.sql`
    SELECT * FROM bot_requests WHERE status = 'running'`)

  for (const request of cut) {
    host.waitUntil(
      sendAnswer(host, request, {
        outcome: "blocked",
        text: blockedText("My turn was cut off by a restart.", "Ask me again."),
        files: [],
      }),
    )
  }
}

/**
 * After a turn that answered a request: holds the answer when the turn handed work on (the answers
 * it waits on bring a later turn), otherwise sends the reply back as the answer.
 */
async function settleRequest(host: BotHost, requestId: string, run: BackgroundTurn): Promise<void> {
  const request = requestOf(host, requestId)

  if (!request || request.status !== "running") return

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
    host.sql`UPDATE bot_requests SET status = 'held' WHERE id = ${requestId}`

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

/**
 * Settles a request with its answer: stored with the request (marked done, so no turn answers it
 * again), then delivered to the bot that asked. A failed delivery is tried again later.
 */
async function sendAnswer(
  host: BotHost,
  request: BotRequestRow,
  answer: StoredAnswer,
): Promise<void> {
  storeAnswer(host, request.id, answer)
  await deliverAnswer(host, { id: request.id })
}

/** Scheduled (and right after a request settles): hands a stored answer to the bot that asked. */
export function deliverAnswer(host: BotHost, payload: { id: string }): Promise<void> {
  return deliverStoredAnswer(host, payload, (delivery) => handOver(host, delivery))
}

/** The asking bot gets the answer, if it is still on the user's roster. */
async function handOver(host: BotHost, delivery: AnswerDelivery): Promise<void> {
  const owner = parseBotAgentName(host.name)

  if (!owner) return

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

  // A deleted bot's object would be made again just to hear this; nobody is waiting there.
  if (!(await hub.hasBot(delivery.fromBotId))) return

  const asker = await getAgentByName(
    host.env.BOT_AGENT,
    botAgentName(owner.userId, delivery.fromBotId),
  )

  await asker.botAnswer({ ...delivery.answer, taskId: delivery.taskId, fromBotId: owner.botId })
}

/** Start-up: answers settled but not yet handed to the asking bot are tried again. */
export function repairAnswerDeliveries(host: BotHost): void {
  for (const id of undeliveredAnswers(host)) host.waitUntil(deliverAnswer(host, { id }))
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
