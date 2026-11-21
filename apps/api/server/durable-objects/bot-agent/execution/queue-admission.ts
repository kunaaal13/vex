import type { LogEvent } from "@vex/core/chat/events"
import { MessageOrigin } from "@vex/core/chat/provenance"
import { cliTurnKey } from "@vex/core/engines/delivery"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import { type AdmittedTurn, admitUserTurn } from "@vex/server/chat/event-store"
import { openTurnOf } from "@vex/server/chat/thread-store"

import { append, publishUserTurn } from "../conversation/events"
import type { BotHost } from "../host"
import { publishQueue, queueHasHeldSteer } from "./queue-state"

/**
 * How a chat's queued messages leave the queue: drained into a new turn when the chat is free, or
 * steered into the CLI turn running now. Both claim the row before anything waits.
 */

/** A queued message as steering and draining read it. */
interface QueuedItem {
  id: number
  text: string
  client_id: string
  attachments: string | null
  origin: string | null
}

/** A queued row's recorded origin; null for rows queued before origins were recorded. */
function queuedOrigin(cell: string | null): MessageOrigin | null {
  return MessageOrigin.safeParse(cell).data ?? null
}

/**
 * Sends a queued message into the captured running CLI turn. The queue already holds the row
 * durably, so only an explicit refusal can send it as a new turn.
 */
export async function steerIntoTurn(
  host: BotHost,
  threadId: number,
  id: number,
  turnId: number,
): Promise<"injected" | "not_admitted" | "unconfirmed"> {
  const turn = host.state.running.get(turnId)

  const [item] = host.sql<QueuedItem>`
    SELECT id, text, client_id, attachments, origin
    FROM queued WHERE id = ${id} AND thread_id = ${threadId} AND steer_held = 1`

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

  const message: Extract<LogEvent, { type: "user_msg" }> = {
    type: "user_msg",
    text: item.text,
    clientId: item.client_id,
  }
  const origin = queuedOrigin(item.origin)

  if (origin) message.origin = origin

  // Joining the original turn and deleting the hold are one atomic write.
  append(host, threadId, turn.turnId, message, (storage) => {
    storage.sql.exec("DELETE FROM queued WHERE id = ? AND thread_id = ?", id, threadId)
  })
  host.state.deskAllows.delete(item.client_id)

  return "injected"
}

/**
 * Starts the next queued message when the thread is free and the queue is not paused. Admission
 * is synchronous; the turn itself runs in `waitUntil`, so this resolves once it is admitted and
 * never holds its caller (a Resume, a Steer, a scheduled callback) for the whole turn.
 */
export async function drainQueue(host: BotHost, threadId: number): Promise<void> {
  if (
    host.state.pendingClosures.has(threadId) ||
    host.state.pausedQueues.has(threadId) ||
    queueHasHeldSteer(host, threadId) ||
    openTurnOf(host.storage, threadId)
  )
    return

  const [next] = host.sql<Pick<QueuedItem, "id" | "text" | "client_id" | "attachments" | "origin">>`
    SELECT id, text, client_id, attachments, origin FROM queued WHERE thread_id = ${threadId}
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
      queuedOrigin(next.origin),
      next.id,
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
  host.waitUntil(host.runTurn(threadId, admitted.record.turnId, true))
}
