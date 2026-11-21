import { type QueuedItemInput, UpdateQueuedInput } from "@vex/core/chat/queue-schema"
import type { ThreadIdInput } from "@vex/core/chat/schema"
import { socketError } from "@vex/core/protocol/socket-error"
import { DELEGATION_CHECK_MS } from "@vex/core/tools/delegation"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import { openCards } from "@vex/server/chat/card-queries"
import { openTurnOf } from "@vex/server/chat/thread-store"

import type { BotHost } from "../host"
import { settleCard } from "../tools/cards"
import { steerIntoTurn } from "./queue-admission"
import { pauseAndStopQueue, publishQueue, removeQueueItem, steerQueue } from "./queue-state"
import { stopRunningTurn } from "./stop-turn"
import { watchDelegatedTurn } from "./watch-delegated-turn"

/** Each chat's queue of waiting messages, Stop and Steer, and the watch on delegated turns. */

/** Stops the running turn; queued messages wait until the user resumes or steers. */
export function stop(host: BotHost, input: ThreadIdInput): Promise<void> {
  return pauseAndStopQueue(host, input, (threadId) => stopThread(host, threadId))
}

/**
 * Sends a queued message now. A CLI turn that can take it gets it mid-turn (ACP's steering
 * extension), and the message joins that turn's log. Otherwise, or with files attached, it moves
 * to the front and the running turn stops for it.
 */
export function steer(host: BotHost, input: QueuedItemInput): Promise<void> {
  return steerQueue(host, input, {
    inject: (threadId, id, turnId) => steerIntoTurn(host, threadId, id, turnId),
    stop: (threadId, turnId) => stopThread(host, threadId, turnId),
  })
}

export function unqueue(host: BotHost, input: QueuedItemInput): void {
  removeQueueItem(host, input, false)
}

/**
 * Rewrites a queued message before it starts. Refused once it left the queue (started, steered or
 * removed). Its client id stays, so a retried send of the original still finds it.
 */
export function updateQueued(host: BotHost, input: UpdateQueuedInput): void {
  const { threadId, id, text } = UpdateQueuedInput.parse(input)

  const [item] = host.sql<{ attachments: string | null; client_id: string; steer_held: number }>`
    SELECT attachments, client_id, steer_held FROM queued WHERE id = ${id} AND thread_id = ${threadId}`

  if (!item) throw socketError("not_found", "That message already started or left the queue")

  if (item.steer_held)
    throw socketError("busy", "This message may already have reached the runner.")

  if (!text && queuedAttachments(item.attachments).length === 0) {
    throw socketError("invalid_input", "Write a message or remove it from the queue")
  }

  host.sql`UPDATE queued SET text = ${text} WHERE id = ${id} AND thread_id = ${threadId}`
  host.state.deskAllows.delete(item.client_id)
  publishQueue(host, threadId)
}

/**
 * Checks delegated progress every minute. A quiet turn with a card waiting on the user is not
 * interrupted; remote cancellation is never treated as permission to repeat the work.
 */
export async function watchTurn(
  host: BotHost,
  threadId: number,
  turnId: number,
  run: () => Promise<void>,
) {
  return watchDelegatedTurn(run, {
    sample: () => {
      const turn = host.state.running.get(turnId)

      if (!turn) return null

      try {
        const waitingOnUser = openCards(host.storage).some((card) => card.turn_id === turnId)

        return { lastActivity: turn.lastActivity, waitingOnUser, remote: turn.cli !== null }
      } catch {
        console.warn("Could not check cards while watching a delegated turn")

        return null
      }
    },
    stop: async () => {
      if (
        host.state.pendingClosures.has(threadId) ||
        openTurnOf(host.storage, threadId)?.id !== turnId
      )
        return false

      await stopThread(host, threadId, turnId)

      return true
    },
    every: (check) => {
      const timer = setInterval(check, DELEGATION_CHECK_MS)

      return () => clearInterval(timer)
    },
  })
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
export async function stopThread(
  host: BotHost,
  threadId: number,
  expectedTurnId?: number,
): Promise<void> {
  const open = openTurnOf(host.storage, threadId)

  if (
    !open ||
    (expectedTurnId !== undefined && open.id !== expectedTurnId) ||
    host.state.pendingClosures.has(threadId)
  )
    return

  stopForTurn(host, open.id).abort()

  const turn = host.state.running.get(open.id)

  if (!turn) return

  await stopRunningTurn(host.storage, turn, {
    expireCard: (cardId) => settleCard(host, cardId, "expired"),
    stopCli: async (cli, userId, key) => {
      if (cli === "sandbox") await host.env.SANDBOX.getByName(userId).stopTurn(key)
      else await host.env.RUNNER_HUB.getByName(userId).stopTurn(key)
    },
  })
}
