import { turnOfClientId } from "@vex/server/chat/history-store"
import { openTurnOf } from "@vex/server/chat/thread-store"

import type { BotHost } from "../host"

/**
 * Webhook deliveries waiting for their chat: each is stored when it is accepted and started as a
 * background turn once the chat is free, in the order they came, so a delivery that arrives
 * while the chat answers the last one is never refused.
 */

/** How long a waiting delivery waits before it checks its chat again (seconds). */
const WEBHOOK_RETRY_SECONDS = 30

/** How long a delivery may wait for its chat before it is dropped. */
const WEBHOOK_BACKLOG_MS = 6 * 60 * 60_000

/** A delivery accepted for a webhook's chat, with the prompt its turn answers. */
export interface QueuedDelivery {
  clientId: string
  webhookId: number
  threadId: number
  text: string
  label: string
  at: number
}

/** Stores a delivery and starts it now when its chat is free, else checks back shortly. */
export async function queueDelivery(host: BotHost, delivery: QueuedDelivery): Promise<void> {
  const waiting = webhookChatBusy(host, delivery.threadId)

  host.sql`INSERT OR IGNORE INTO webhook_backlog
    (client_id, webhook_id, thread_id, text, label, created_at)
    VALUES (${delivery.clientId}, ${delivery.webhookId}, ${delivery.threadId}, ${delivery.text},
      ${delivery.label}, ${delivery.at})`

  if (waiting) {
    await host.schedule(WEBHOOK_RETRY_SECONDS, "runWebhookDelivery", {
      clientId: delivery.clientId,
    })

    return
  }

  await runWebhookDelivery(host, { clientId: delivery.clientId })
}

/** Whether a turn holds the chat, or an earlier delivery is still waiting for it. */
export function webhookChatBusy(host: BotHost, threadId: number): boolean {
  const [waiting] = host.sql<{ n: number }>`
    SELECT COUNT(*) AS n FROM webhook_backlog WHERE thread_id = ${threadId}`

  return (
    (waiting?.n ?? 0) > 0 ||
    host.state.pendingClosures.has(threadId) ||
    openTurnOf(host.storage, threadId) !== null
  )
}

/**
 * Scheduled (and at once for a delivery to an idle chat): starts the chat's oldest waiting
 * delivery as a background turn, admitted before this returns; the turn runs on in `waitUntil`.
 * A busy chat is tried again shortly, and one still busy hours later loses the delivery.
 */
export async function runWebhookDelivery(
  host: BotHost,
  payload: { clientId: string },
): Promise<void> {
  const [asked] = host.sql<{ thread_id: number }>`
    SELECT thread_id FROM webhook_backlog WHERE client_id = ${payload.clientId}`

  if (!asked) return

  // Deliveries to one chat run in the order they came.
  const [next] = host.sql<{
    client_id: string
    thread_id: number
    text: string
    label: string
    created_at: number
  }>`SELECT client_id, thread_id, text, label, created_at FROM webhook_backlog
    WHERE thread_id = ${asked.thread_id} ORDER BY created_at, client_id LIMIT 1`

  if (!next) return

  const retry = () =>
    host.schedule(WEBHOOK_RETRY_SECONDS, "runWebhookDelivery", { clientId: next.client_id })

  if (Date.now() - next.created_at > WEBHOOK_BACKLOG_MS) {
    host.sql`DELETE FROM webhook_backlog WHERE client_id = ${next.client_id}`
    console.warn("Dropped a webhook delivery whose chat stayed busy.")

    return
  }

  if (host.state.pendingClosures.has(next.thread_id) || openTurnOf(host.storage, next.thread_id)) {
    await retry()

    return
  }

  const run = host.backgroundTurn({
    threadId: next.thread_id,
    text: next.text,
    clientId: next.client_id,
    // A delivery is sent from outside: it informs the turn and never authorises anything.
    origin: "external",
    label: next.label,
  })

  // Admitted (or run before): it leaves the backlog, and the next one waits for this turn.
  if (turnOfClientId(host.storage, next.client_id) !== null) {
    host.sql`DELETE FROM webhook_backlog WHERE client_id = ${next.client_id}`
  }

  const afterRun = async () => {
    const result = await run

    if (result.status === "busy") {
      await retry()

      return
    }

    // Whatever came in meanwhile goes next.
    const [later] = host.sql<{ client_id: string }>`SELECT client_id FROM webhook_backlog
      WHERE thread_id = ${next.thread_id} ORDER BY created_at, client_id LIMIT 1`

    if (later) await runWebhookDelivery(host, { clientId: later.client_id })
  }

  host.waitUntil(afterRun())
}
