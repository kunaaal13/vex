import type { ThreadQueue } from "@vex/core/chat/queue-schema"
import { ThreadIdInput } from "@vex/core/chat/schema"
import type { ServerMessage } from "@vex/core/protocol/bot-socket"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"

import type { BotHost } from "../host"
import { closeExecutionTurn } from "./close-turn"

type QueueStateHost = Pick<BotHost, "state" | "sql" | "broadcast">
type QueueResumeHost = QueueStateHost &
  Parameters<typeof closeExecutionTurn>[0] &
  Pick<BotHost, "drainQueue">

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
  publishQueue(host, threadId)
  await host.drainQueue(threadId)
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
