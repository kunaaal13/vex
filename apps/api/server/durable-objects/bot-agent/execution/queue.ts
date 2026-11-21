import { QueuedItemInput, UpdateQueuedInput } from "@vex/core/chat/queue-schema"
import { ThreadIdInput } from "@vex/core/chat/schema"
import { cliTurnKey } from "@vex/core/engines/delivery"
import { socketError } from "@vex/core/protocol/socket-error"
import { DELEGATION_CHECK_MS, isStuck } from "@vex/core/tools/delegation"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import { openCards } from "@vex/server/chat/card-queries"
import { type AdmittedTurn, admitUserTurn } from "@vex/server/chat/event-store"
import { openTurnOf } from "@vex/server/chat/thread-store"

import { append, publishUserTurn } from "../conversation/events"
import type { BotHost } from "../host"
import { settleCard } from "../tools/cards"
import { publishQueue } from "./queue-state"

/** Each chat's queue of waiting messages, Stop and Steer, and the watch on delegated turns. */

/** Stops the running turn; queued messages wait until the user resumes or steers. */
export async function stop(host: BotHost, input: ThreadIdInput): Promise<void> {
  const { threadId } = ThreadIdInput.parse(input)

  host.state.pausedQueues.add(threadId)
  publishQueue(host, threadId)
  await stopThread(host, threadId)
}

/**
 * Sends a queued message now. A CLI turn that can take it gets it mid-turn (ACP's steering
 * extension), and the message joins that turn's log. Otherwise, or with files attached, it moves
 * to the front and the running turn stops for it.
 */
export async function steer(host: BotHost, input: QueuedItemInput): Promise<void> {
  const { threadId, id } = QueuedItemInput.parse(input)
  const injected = await steerIntoTurn(host, threadId, id)

  if (injected) return

  host.sql`UPDATE queued SET position =
    COALESCE((SELECT MIN(position) FROM queued WHERE thread_id = ${threadId}), 0) - 1
    WHERE id = ${id} AND thread_id = ${threadId}`

  // Steering may await the runner while finalization fails. Only explicit resume closes it.
  if (host.state.pendingClosures.has(threadId)) {
    publishQueue(host, threadId)

    return
  }

  host.state.pausedQueues.delete(threadId)
  publishQueue(host, threadId)

  if (openTurnOf(host.storage, threadId)) await stopThread(host, threadId)
  else await drainQueue(host, threadId)
}

/**
 * Sends a queued message into the chat's running CLI turn. True when the CLI took it: the item
 * leaves the queue and joins the turn's log as the user's message. Files need the next turn.
 */
async function steerIntoTurn(host: BotHost, threadId: number, id: number): Promise<boolean> {
  const turn = [...host.state.running.values()].find((running) => running.threadId === threadId)

  const [item] = host.sql<{
    text: string
    client_id: string
    attachments: string | null
    owner_authored: number
  }>`
    SELECT text, client_id, attachments, owner_authored FROM queued
    WHERE id = ${id} AND thread_id = ${threadId}`

  if (!turn?.cli || !item || queuedAttachments(item.attachments).length > 0) return false

  const key = cliTurnKey(turn.botId, turn.turnId)

  const outcome =
    turn.cli === "sandbox"
      ? await host.env.SANDBOX.getByName(turn.userId).steerTurn(key, item.text)
      : await host.env.RUNNER_HUB.getByName(turn.userId).steerTurn(key, item.text)

  if (outcome !== "injected") return false

  // The CLI has the message; the turn it joined may have ended while the answer came back, and
  // its log still records it there.
  host.sql`DELETE FROM queued WHERE id = ${id}`
  host.state.deskAllows.delete(item.client_id)
  append(host, threadId, turn.turnId, {
    type: "user_msg",
    text: item.text,
    clientId: item.client_id,
    ownerAuthored: item.owner_authored === 1 ? true : undefined,
  })
  turn.lastActivity = Date.now()
  publishQueue(host, threadId)

  return true
}

export function unqueue(host: BotHost, input: QueuedItemInput): void {
  const { threadId, id } = QueuedItemInput.parse(input)

  const [removed] = host.sql<{ client_id: string }>`
    DELETE FROM queued WHERE id = ${id} AND thread_id = ${threadId} RETURNING client_id`

  if (removed) host.state.deskAllows.delete(removed.client_id)

  publishQueue(host, threadId)
}

/**
 * Rewrites a queued message before it starts. Refused once it left the queue (started, steered or
 * removed). Its client id stays, so a retried send of the original still finds it.
 */
export function updateQueued(host: BotHost, input: UpdateQueuedInput): void {
  const { threadId, id, text } = UpdateQueuedInput.parse(input)

  const [item] = host.sql<{ attachments: string | null; client_id: string }>`
    SELECT attachments, client_id FROM queued WHERE id = ${id} AND thread_id = ${threadId}`

  if (!item) throw socketError("not_found", "That message already started or left the queue")

  if (!text && queuedAttachments(item.attachments).length === 0) {
    throw socketError("invalid_input", "Write a message or remove it from the queue")
  }

  host.sql`UPDATE queued SET text = ${text} WHERE id = ${id} AND thread_id = ${threadId}`
  host.state.deskAllows.delete(item.client_id)
  publishQueue(host, threadId)
}

/**
 * Runs a delegated turn, checking every minute that it still makes progress. A turn quiet for
 * `DELEGATION_SILENCE_MS` with no card waiting on the user is stopped. Resolves true when it was.
 */
export async function watchTurn(
  host: BotHost,
  threadId: number,
  turnId: number,
  run: () => Promise<void>,
) {
  let stuck = false

  const timer = setInterval(() => {
    const turn = host.state.running.get(turnId)
    const waitingOnUser = openCards(host.storage).some((card) => card.turn_id === turnId)

    if (turn && isStuck({ lastActivity: turn.lastActivity, waitingOnUser }, Date.now())) {
      stuck = true
      clearInterval(timer)
      void stopThread(host, threadId)
    }
  }, DELEGATION_CHECK_MS)

  try {
    await run()
  } finally {
    clearInterval(timer)
  }

  return stuck
}

/** Gets the same abort handle whether Stop or execution reaches an admitted turn first. */
export function stopForTurn(host: Pick<BotHost, "state">, turnId: number): AbortController {
  const existing = host.state.turnStops.get(turnId)

  if (existing) return existing

  const stop = new AbortController()

  host.state.turnStops.set(turnId, stop)

  return stop
}

/** Aborts setup or execution, cancels a CLI prompt and closes its cards. */
export async function stopThread(host: BotHost, threadId: number): Promise<void> {
  const open = openTurnOf(host.storage, threadId)

  if (!open || host.state.pendingClosures.has(threadId)) return

  stopForTurn(host, open.id).abort()

  const turn = host.state.running.get(open.id)

  if (!turn) return

  // Nobody can answer a card for a stopped turn; closing them releases the waiting CLI.
  for (const card of openCards(host.storage)) {
    if (card.turn_id === turn.turnId) settleCard(host, card.id, "expired")
  }

  const key = cliTurnKey(turn.botId, turn.turnId)

  if (turn.cli === "sandbox") await host.env.SANDBOX.getByName(turn.userId).stopTurn(key)

  if (turn.cli === "runner") await host.env.RUNNER_HUB.getByName(turn.userId).stopTurn(key)
}

/** Starts the next queued message when the thread is free and the queue is not paused. */
export async function drainQueue(host: BotHost, threadId: number): Promise<void> {
  if (
    host.state.pendingClosures.has(threadId) ||
    host.state.pausedQueues.has(threadId) ||
    openTurnOf(host.storage, threadId)
  )
    return

  const [next] = host.sql<{
    id: number
    text: string
    client_id: string
    attachments: string | null
    owner_authored: number
  }>`
    SELECT id, text, client_id, attachments, owner_authored FROM queued WHERE thread_id = ${threadId}
    ORDER BY position, id LIMIT 1`

  if (!next) return

  let admitted: AdmittedTurn

  try {
    admitted = admitUserTurn(
      host.storage,
      threadId,
      next.text,
      next.client_id,
      queuedAttachments(next.attachments),
      { queuedId: next.id, ownerAuthored: next.owner_authored === 1 },
    )
  } catch (cause) {
    host.state.pausedQueues.add(threadId)

    try {
      publishQueue(host, threadId)
    } catch {
      console.warn("Could not publish paused queue after admission failure")
    }

    throw cause
  }

  try {
    publishQueue(host, threadId)
  } catch {
    console.warn("Could not publish queue after turn admission")
  }

  publishUserTurn(host, admitted)
  await host.runTurn(threadId, admitted.record.turnId, true)
}
