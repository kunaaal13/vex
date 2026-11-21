import { QueuedItemInput, type QueuedMessage, type ThreadQueue } from "@vex/core/chat/queue-schema"
import { StopTurnInput, ThreadIdInput } from "@vex/core/chat/schema"
import type { ServerMessage } from "@vex/core/protocol/bot-socket"
import { socketError } from "@vex/core/protocol/socket-error"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import { openTurnOf } from "@vex/server/chat/thread-store"

import type { BotHost } from "../host"
import { closeExecutionTurn } from "./close-turn"

type QueueStateHost = Pick<BotHost, "state" | "sql" | "broadcast">
type QueueResumeHost = QueueStateHost &
  Parameters<typeof closeExecutionTurn>[0] &
  Pick<BotHost, "drainQueue">

/** Pauses queued messages before stopping the active turn. */
export async function pauseAndStopQueue(
  host: QueueStateHost,
  input: ThreadIdInput,
  stop: (threadId: number) => Promise<void>,
): Promise<void> {
  const { threadId } = ThreadIdInput.parse(input)

  host.state.pausedQueues.add(threadId)
  publishQueueBestEffort(host, threadId)
  await stop(threadId)
}

/** Stops only the turn the client saw. The check, pause and initial abort are synchronous. */
export async function stopDisplayedQueueTurn(
  host: QueueStateHost & Pick<BotHost, "storage">,
  input: StopTurnInput,
  stop: (threadId: number) => Promise<void>,
): Promise<boolean> {
  const { threadId, turnId } = StopTurnInput.parse(input)

  if (host.state.pendingClosures.has(threadId) || openTurnOf(host.storage, threadId)?.id !== turnId)
    return false

  await pauseAndStopQueue(host, { threadId }, stop)

  return true
}

/** The thread's queued messages, and whether the queue waits for the user. */
export function listQueue(host: QueueStateHost, input: ThreadIdInput): ThreadQueue {
  const { threadId } = ThreadIdInput.parse(input)

  return queueOf(host, threadId)
}

/** Lets a paused queue run again. */
export async function resumeQueue(host: QueueResumeHost, input: ThreadIdInput): Promise<void> {
  const { threadId } = ThreadIdInput.parse(input)

  assertSteerClear(host, threadId)
  const pending = host.state.pendingClosures.get(threadId)

  if (pending) {
    // Synchronous: no admission can interleave between closure and releasing the hold.
    closeExecutionTurn(host, { threadId, ...pending })
    host.state.pendingClosures.delete(threadId)
  }

  host.state.pausedQueues.delete(threadId)
  publishQueueBestEffort(host, threadId)
  await host.drainQueue(threadId)
}

type QueueSteerHost = QueueStateHost & Pick<BotHost, "storage" | "drainQueue">

interface QueueSteerExecution {
  inject(
    threadId: number,
    id: number,
    turnId: number,
  ): Promise<"injected" | "not_admitted" | "unconfirmed">
  stop(threadId: number, turnId: number): Promise<void>
}

/** Promotes an item only if its running CLI did not take it. */
export async function steerQueue(
  host: QueueSteerHost,
  input: QueuedItemInput,
  execution: QueueSteerExecution,
): Promise<void> {
  const { threadId, id } = QueuedItemInput.parse(input)

  assertSteerClear(host, threadId)
  const original = openTurnOf(host.storage, threadId)?.id

  if (original !== undefined) {
    // Claim before awaiting dispatch. A turn can finish (or the DO can restart) before its
    // receipt arrives. Neither a queue drain nor a second Steer can replay this message.
    const [held] = host.sql<{ id: number }>`UPDATE queued SET steer_held = 1
      WHERE id = ${id} AND thread_id = ${threadId} RETURNING id`

    if (!held) return

    host.state.pendingSteers.add(threadId)
    let outcome: Awaited<ReturnType<QueueSteerExecution["inject"]>> = "unconfirmed"

    try {
      outcome = await execution.inject(threadId, id, original)
    } catch {
      // An RPC or log-write failure does not prove that the CLI did not get the message.
      // A wake broadcast can fail after the atomic log+delete has already committed.
      if (!queueHasHeldSteer(host, threadId)) outcome = "injected"
      else console.warn("Could not confirm queued steer")
    } finally {
      host.state.pendingSteers.delete(threadId)
    }

    if (outcome === "injected") {
      publishQueueBestEffort(host, threadId)
      await host.drainQueue(threadId)

      return
    }

    if (outcome === "unconfirmed") {
      publishQueueBestEffort(host, threadId)

      throw steerUnconfirmed()
    }

    host.sql`UPDATE queued SET steer_held = 0 WHERE id = ${id} AND thread_id = ${threadId}`
  }

  const [promoted] = host.sql<{ id: number }>`UPDATE queued SET position =
    COALESCE((SELECT MIN(position) FROM queued WHERE thread_id = ${threadId}), 0) - 1
    WHERE id = ${id} AND thread_id = ${threadId} RETURNING id`

  if (!promoted) return

  // Steering may await the runner while finalization fails. Only explicit resume closes it.
  if (host.state.pendingClosures.has(threadId)) {
    publishQueueBestEffort(host, threadId)

    return
  }

  host.state.pausedQueues.delete(threadId)
  publishQueueBestEffort(host, threadId)

  const current = openTurnOf(host.storage, threadId)?.id

  if (current === undefined) await host.drainQueue(threadId)
  else if (current === original) await execution.stop(threadId, current)
}

/** Reads queued messages, retaining the pause while durable closure is unresolved. */
export function queueOf(host: QueueStateHost, threadId: number): ThreadQueue {
  const items = host.sql<{
    id: number
    text: string
    attachments: string | null
    steer_held: number
  }>`
    SELECT id, text, attachments, steer_held FROM queued WHERE thread_id = ${threadId}
    ORDER BY position, id`.map((item): QueuedMessage => ({
    id: item.id,
    text: item.text,
    attachments: queuedAttachments(item.attachments),
    heldBySteer: item.steer_held ? true : undefined,
  }))

  return {
    items,
    paused:
      (host.state.pausedQueues.has(threadId) ||
        host.state.pendingClosures.has(threadId) ||
        queueHasHeldSteer(host, threadId)) &&
      items.length > 0,
  }
}

/** Broadcasts the queue snapshot after admission, pause or explicit resume changes. */
export function publishQueue(host: QueueStateHost, threadId: number): void {
  const message: ServerMessage = { type: "queue", threadId, ...queueOf(host, threadId) }

  host.broadcast(JSON.stringify(message))
}

function publishQueueBestEffort(host: QueueStateHost, threadId: number): void {
  try {
    publishQueue(host, threadId)
  } catch {
    console.warn("Could not publish queue after user action")
  }
}

/** A dispatch with no definitive receipt must never fall back to a new turn. */
export function queueHasHeldSteer(host: Pick<BotHost, "sql">, threadId: number): boolean {
  return (
    host.sql`SELECT id FROM queued WHERE thread_id = ${threadId} AND steer_held = 1 LIMIT 1`
      .length > 0
  )
}

function assertSteerClear(host: QueueStateHost, threadId: number): void {
  if (host.state.pendingSteers.has(threadId))
    throw socketError("busy", "Steer is still waiting for a runner receipt.")

  if (queueHasHeldSteer(host, threadId)) throw steerUnconfirmed()
}

function steerUnconfirmed(): Error {
  return socketError(
    "busy",
    "The runner may already have this message. Check the original turn, then discard the held message before resuming. Do not resend it.",
  )
}

/** Held messages use a separate discard action, never the recoverable removal with Undo. */
export function removeQueueItem(host: QueueStateHost, input: QueuedItemInput, held: boolean): void {
  const { threadId, id } = QueuedItemInput.parse(input)

  if (host.state.pendingSteers.has(threadId))
    throw socketError("busy", "Steer is still waiting for a runner receipt.")

  const [item] = host.sql<{ steer_held: number }>`SELECT steer_held FROM queued
    WHERE id = ${id} AND thread_id = ${threadId}`

  if (!item) throw socketError("not_found", "That message already started or left the queue")

  if (Boolean(item.steer_held) !== held)
    throw socketError("busy", "The message changed. Check the queue before removing it.")

  const [removed] = host.sql<{ client_id: string }>`DELETE FROM queued
    WHERE id = ${id} AND thread_id = ${threadId} RETURNING client_id`

  if (held) host.state.pausedQueues.add(threadId)

  if (removed) host.state.deskAllows.delete(removed.client_id)

  publishQueueBestEffort(host, threadId)
}
