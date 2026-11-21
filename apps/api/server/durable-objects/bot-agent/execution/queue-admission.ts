import type { LogEvent } from "@vex/core/chat/events"
import { MessageOrigin } from "@vex/core/chat/provenance"
import { cliTurnKey } from "@vex/core/engines/delivery"
import { queuedAttachments } from "@vex/server/chat/attachment-cells"
import { type AdmittedTurn, admitUserTurn } from "@vex/server/chat/event-store"
import { openTurnOf } from "@vex/server/chat/thread-store"

import { append, publishUserTurn } from "../conversation/events"
import type { BotHost } from "../host"
import { publishQueue } from "./queue-state"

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
  position: number
  created_at: number
  origin: string | null
}

/** A queued row's recorded origin; null for rows queued before origins were recorded. */
function queuedOrigin(cell: string | null): MessageOrigin | null {
  return MessageOrigin.safeParse(cell).data ?? null
}

/**
 * Sends a queued message into the chat's running CLI turn. True when the CLI took it: the item
 * leaves the queue and joins the turn's log as the user's message. Files need the next turn. The
 * row is claimed before the CLI is asked, so a second Steer or a drain cannot deliver it again;
 * it goes back where it was when the CLI did not take it.
 */
export async function steerIntoTurn(host: BotHost, threadId: number, id: number): Promise<boolean> {
  const turn = [...host.state.running.values()].find((running) => running.threadId === threadId)

  const [item] = host.sql<QueuedItem>`
    SELECT id, text, client_id, attachments, position, created_at, origin
    FROM queued WHERE id = ${id} AND thread_id = ${threadId}`

  if (!turn?.cli || !item || queuedAttachments(item.attachments).length > 0) return false

  host.sql`DELETE FROM queued WHERE id = ${id}`
  publishQueue(host, threadId)

  const key = cliTurnKey(turn.botId, turn.turnId)
  const steering =
    turn.cli === "sandbox"
      ? host.env.SANDBOX.getByName(turn.userId).steerTurn(key, item.text)
      : host.env.RUNNER_HUB.getByName(turn.userId).steerTurn(key, item.text)
  const outcome = await steering.catch((cause: unknown) => {
    restoreQueued(host, threadId, item)

    throw cause
  })

  if (outcome !== "injected") {
    restoreQueued(host, threadId, item)

    return false
  }

  // The CLI has the message; the turn it joined may have ended while the answer came back, and
  // its log still records it there.
  const message: Extract<LogEvent, { type: "user_msg" }> = {
    type: "user_msg",
    text: item.text,
    clientId: item.client_id,
  }
  const origin = queuedOrigin(item.origin)

  if (origin) message.origin = origin

  append(host, threadId, turn.turnId, message)
  turn.lastActivity = Date.now()

  return true
}

/** Puts a claimed queued message back as it was, unless its chat is gone. */
function restoreQueued(host: BotHost, threadId: number, item: QueuedItem): void {
  host.sql`INSERT OR IGNORE INTO queued
    (id, thread_id, text, client_id, position, created_at, attachments, origin)
    SELECT ${item.id}, ${threadId}, ${item.text}, ${item.client_id}, ${item.position},
      ${item.created_at}, ${item.attachments}, ${item.origin}
    WHERE EXISTS (SELECT 1 FROM threads WHERE id = ${threadId})`
  publishQueue(host, threadId)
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
