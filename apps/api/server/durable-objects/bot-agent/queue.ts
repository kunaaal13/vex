import { openCards, openTurnOf } from "@kriyabot/chat/event-store"
import {
  QueuedItemInput,
  type ServerMessage,
  ThreadIdInput,
  type ThreadQueue,
} from "@kriyabot/protocol/bot-socket"
import { DELEGATION_CHECK_MS, isStuck } from "@kriyabot/tools/delegation"

import { settleCard } from "./cards"
import { startUserTurn } from "./events"
import { queuedAttachments } from "./helpers"
import type { BotHost } from "./host"

/** Each chat's queue of waiting messages, Stop and Steer, and the watch on delegated turns. */

/** The thread's queued messages, and whether the queue waits for the user. */
export function listQueue(host: BotHost, input: ThreadIdInput): ThreadQueue {
  const { threadId } = ThreadIdInput.parse(input)

  return queueOf(host, threadId)
}

/** Stops the running turn; queued messages wait until the user resumes or steers. */
export async function stop(host: BotHost, input: ThreadIdInput): Promise<void> {
  const { threadId } = ThreadIdInput.parse(input)

  host.state.pausedQueues.add(threadId)
  publishQueue(host, threadId)
  await stopThread(host, threadId)
}

/** Sends a queued message now: it moves to the front and the running turn stops for it. */
export async function steer(host: BotHost, input: QueuedItemInput): Promise<void> {
  const { threadId, id } = QueuedItemInput.parse(input)

  host.sql`UPDATE queued SET position =
    COALESCE((SELECT MIN(position) FROM queued WHERE thread_id = ${threadId}), 0) - 1
    WHERE id = ${id} AND thread_id = ${threadId}`
  host.state.pausedQueues.delete(threadId)
  publishQueue(host, threadId)

  if (openTurnOf(host.storage, threadId)) await stopThread(host, threadId)
  else await drainQueue(host, threadId)
}

export function unqueue(host: BotHost, input: QueuedItemInput): void {
  const { threadId, id } = QueuedItemInput.parse(input)

  host.sql`DELETE FROM queued WHERE id = ${id} AND thread_id = ${threadId}`
  publishQueue(host, threadId)
}

/** Lets a paused queue run again. */
export async function resumeQueue(host: BotHost, input: ThreadIdInput): Promise<void> {
  const { threadId } = ThreadIdInput.parse(input)

  host.state.pausedQueues.delete(threadId)
  publishQueue(host, threadId)
  await drainQueue(host, threadId)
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

/** Ends the thread's running turn: aborts the engine call, cancels a CLI prompt, closes its cards. */
export async function stopThread(host: BotHost, threadId: number): Promise<void> {
  const turn = [...host.state.running.values()].find((running) => running.threadId === threadId)

  if (!turn) return

  turn.stop.abort()

  // Nobody can answer a card for a stopped turn; closing them releases the waiting CLI.
  for (const card of openCards(host.storage)) {
    if (card.turn_id === turn.turnId) settleCard(host, card.id, "expired")
  }

  const key = String(turn.turnId)

  if (turn.cli === "sandbox") await host.env.SANDBOX.getByName(turn.userId).stopTurn(key)

  if (turn.cli === "runner") await host.env.RUNNER_HUB.getByName(turn.userId).stopTurn(key)
}

/** Starts the next queued message when the thread is free and the queue is not paused. */
export async function drainQueue(host: BotHost, threadId: number): Promise<void> {
  if (host.state.pausedQueues.has(threadId) || openTurnOf(host.storage, threadId)) return

  const [next] = host.sql<{
    id: number
    text: string
    client_id: string
    attachments: string | null
  }>`
    SELECT id, text, client_id, attachments FROM queued WHERE thread_id = ${threadId}
    ORDER BY position, id LIMIT 1`

  if (!next) return

  host.sql`DELETE FROM queued WHERE id = ${next.id}`
  publishQueue(host, threadId)

  const attachments = queuedAttachments(next.attachments)

  await host.runTurn(
    threadId,
    startUserTurn(host, threadId, next.text, next.client_id, attachments),
  )
}

export function queueOf(host: BotHost, threadId: number): ThreadQueue {
  const items = host.sql<{ id: number; text: string; attachments: string | null }>`
    SELECT id, text, attachments FROM queued WHERE thread_id = ${threadId}
    ORDER BY position, id`.map((item) => ({
    id: item.id,
    text: item.text,
    attachments: queuedAttachments(item.attachments),
  }))

  return { items, paused: host.state.pausedQueues.has(threadId) && items.length > 0 }
}

export function publishQueue(host: BotHost, threadId: number): void {
  const message: ServerMessage = { type: "queue", threadId, ...queueOf(host, threadId) }

  host.broadcast(JSON.stringify(message))
}
