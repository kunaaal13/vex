import { QueuedItemInput, type ThreadQueue } from "@vex/core/chat/queue-schema"
import { StopTurnInput, ThreadIdInput } from "@vex/core/chat/schema"
import type { ServerMessage } from "@vex/core/protocol/bot-socket"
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
  inject(threadId: number, id: number): Promise<boolean>
  stop(threadId: number): Promise<void>
}

/** Promotes an item only if its running CLI did not take it. */
export async function steerQueue(
  host: QueueSteerHost,
  input: QueuedItemInput,
  execution: QueueSteerExecution,
): Promise<void> {
  const { threadId, id } = QueuedItemInput.parse(input)
  const injected = await execution.inject(threadId, id)

  if (injected) return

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

  if (openTurnOf(host.storage, threadId)) await execution.stop(threadId)
  else await host.drainQueue(threadId)
}

/** Reads queued messages, retaining the pause while durable closure is unresolved. */
export function queueOf(host: QueueStateHost, threadId: number): ThreadQueue {
  const items = host.sql<{ id: number; text: string; attachments: string | null }>`
    SELECT id, text, attachments FROM queued WHERE thread_id = ${threadId}
    ORDER BY position, id`.map((item) => ({
    id: item.id,
    text: item.text,
    attachments: queuedAttachments(item.attachments),
  }))

  return {
    items,
    paused:
      (host.state.pausedQueues.has(threadId) || host.state.pendingClosures.has(threadId)) &&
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
