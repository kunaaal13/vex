import { type QueuedItemInput, UpdateQueuedInput } from "@vex/core/chat/queue-schema"
import type { ThreadIdInput } from "@vex/core/chat/schema"
import { cliTurnKey } from "@vex/core/engines/delivery"
import { socketError } from "@vex/core/protocol/socket-error"
import { DELEGATION_CHECK_MS } from "@vex/core/tools/delegation"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import { openCards } from "@vex/server/chat/card-queries"
import { type AdmittedTurn, admitUserTurn } from "@vex/server/chat/event-store"
import { openTurnOf } from "@vex/server/chat/thread-store"

import { append, publishUserTurn } from "../conversation/events"
import type { BotHost } from "../host"
import { settleCard } from "../tools/cards"
import {
  pauseAndStopQueue,
  publishQueue,
  queueHasHeldSteer,
  removeQueueItem,
  steerQueue,
} from "./queue-state"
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

/**
 * Sends a queued message into the captured CLI turn. Only a definitive refusal permits fallback.
 */
async function steerIntoTurn(
  host: BotHost,
  threadId: number,
  id: number,
  turnId: number,
): Promise<"injected" | "not_admitted" | "unconfirmed"> {
  const turn = host.state.running.get(turnId)

  const [item] = host.sql<{
    text: string
    client_id: string
    attachments: string | null
    owner_authored: number
  }>`
    SELECT text, client_id, attachments, owner_authored FROM queued
    WHERE id = ${id} AND thread_id = ${threadId}`

  if (
    host.state.pendingClosures.has(threadId) ||
    !turn?.cli ||
    !item ||
    queuedAttachments(item.attachments).length > 0
  )
    return "not_admitted"

  const key = cliTurnKey(turn.botId, turn.turnId)

  const outcome =
    turn.cli === "sandbox"
      ? await host.env.SANDBOX.getByName(turn.userId).steerTurn(key, item.text)
      : await host.env.RUNNER_HUB.getByName(turn.userId).steerTurn(key, item.text)

  if (outcome === "idle" || outcome === "unsupported") return "not_admitted"

  if (outcome !== "injected") return "unconfirmed"

  // The CLI has the message; the turn it joined may have ended while the answer came back, and
  // its log still records it there.
  append(
    host,
    threadId,
    turn.turnId,
    {
      type: "user_msg",
      text: item.text,
      clientId: item.client_id,
      ownerAuthored: item.owner_authored === 1 ? true : undefined,
    },
    (storage) => {
      storage.sql.exec("DELETE FROM queued WHERE id = ? AND thread_id = ?", id, threadId)
    },
  )
  host.state.deskAllows.delete(item.client_id)

  return "injected"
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

      await stopThread(host, threadId)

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

  const stop = new AbortController()

  host.state.turnStops.set(turnId, stop)

  return stop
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

/** Starts the next queued message when the thread is free and the queue is not paused. */
export async function drainQueue(host: BotHost, threadId: number): Promise<void> {
  if (
    host.state.pendingClosures.has(threadId) ||
    host.state.pausedQueues.has(threadId) ||
    queueHasHeldSteer(host, threadId) ||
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
