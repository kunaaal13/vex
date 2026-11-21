import { QueuedItemInput, UpdateQueuedInput } from "@vex/core/chat/queue-schema"
import { ThreadIdInput } from "@vex/core/chat/schema"
import { cliTurnKey } from "@vex/core/engines/delivery"
import { socketError } from "@vex/core/protocol/socket-error"
import { DELEGATION_CHECK_MS, isStuck } from "@vex/core/tools/delegation"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import { openCards } from "@vex/server/chat/card-queries"
import { openTurnOf } from "@vex/server/chat/thread-store"

import type { BotHost } from "../host"
import { settleCard } from "../tools/cards"
import { drainQueue, steerIntoTurn } from "./queue-admission"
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

export function unqueue(host: BotHost, input: QueuedItemInput): void {
  const { threadId, id } = QueuedItemInput.parse(input)

  host.sql`DELETE FROM queued WHERE id = ${id} AND thread_id = ${threadId}`
  publishQueue(host, threadId)
}

/**
 * Rewrites a queued message before it starts. Refused once it left the queue (started, steered or
 * removed). Its client id stays, so a retried send of the original still finds it.
 */
export function updateQueued(host: BotHost, input: UpdateQueuedInput): void {
  const { threadId, id, text } = UpdateQueuedInput.parse(input)

  const [item] = host.sql<{ attachments: string | null }>`
    SELECT attachments FROM queued WHERE id = ${id} AND thread_id = ${threadId}`

  if (!item) throw socketError("not_found", "That message already started or left the queue")

  if (!text && queuedAttachments(item.attachments).length === 0) {
    throw socketError("invalid_input", "Write a message or remove it from the queue")
  }

  host.sql`UPDATE queued SET text = ${text} WHERE id = ${id} AND thread_id = ${threadId}`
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

  const controller = new AbortController()

  host.state.turnStops.set(turnId, controller)

  return controller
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
