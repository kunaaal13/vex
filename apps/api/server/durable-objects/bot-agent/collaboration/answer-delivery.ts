import { BotAnswerInput } from "@vex/core/chat/delegation-schema"
import { DELEGATION_DEADLINE_MS } from "@vex/core/tools/delegation"
import type { z } from "zod"

import type { BotHost } from "../host"

/**
 * A settled bot request's answer on its way back to the bot that asked. The answer is stored with
 * the request first; a delivery that fails is tried again on a schedule until the asking bot has
 * it, which `botAnswer` there takes idempotently.
 */

/** A request's answer as stored until the asking bot has it. */
export const StoredAnswer = BotAnswerInput.pick({ outcome: true, text: true, files: true })

export type StoredAnswer = z.infer<typeof StoredAnswer>

/** One answer to hand over: to which bot, for which of its tasks. */
export interface AnswerDelivery {
  fromBotId: number
  taskId: string
  answer: StoredAnswer
}

/** How long after a request arrived its answer stops being retried: the asker's own deadline. */
const DELIVERY_GIVE_UP_MS = DELEGATION_DEADLINE_MS

/** How long a failed delivery waits before it is tried again (seconds). */
export const DELIVERY_RETRY_SECONDS = 60

/** Marks a request done with its answer, waiting to be delivered. */
export function storeAnswer(
  host: Pick<BotHost, "sql">,
  requestId: string,
  answer: StoredAnswer,
): void {
  host.sql`UPDATE bot_requests SET status = 'done', answer = ${JSON.stringify(answer)},
    delivered_at = NULL WHERE id = ${requestId}`
}

/**
 * Hands a stored answer over with `handOver`, marking it delivered once that resolves. A failure
 * schedules another try (`deliverAnswer`), until the asking bot's own deadline has passed.
 */
export async function deliverStoredAnswer(
  host: Pick<BotHost, "sql" | "schedule">,
  payload: { id: string },
  handOver: (delivery: AnswerDelivery) => Promise<void>,
): Promise<void> {
  const [row] = host.sql<{
    from_bot_id: number
    task_id: string
    answer: string | null
    created_at: number
  }>`SELECT from_bot_id, task_id, answer, created_at FROM bot_requests
    WHERE id = ${payload.id} AND status = 'done' AND delivered_at IS NULL`

  const answer = row?.answer ? storedAnswer(row.answer) : null

  if (!row || !answer) return

  const delivered = await handOver({ fromBotId: row.from_bot_id, taskId: row.task_id, answer })
    .then(() => true)
    .catch(() => false)

  if (delivered) {
    host.sql`UPDATE bot_requests SET delivered_at = ${Date.now()} WHERE id = ${payload.id}`

    return
  }

  if (Date.now() - row.created_at >= DELIVERY_GIVE_UP_MS) {
    console.warn("Gave up delivering a bot request's answer.")
    host.sql`UPDATE bot_requests SET delivered_at = ${Date.now()} WHERE id = ${payload.id}`

    return
  }

  await host.schedule(DELIVERY_RETRY_SECONDS, "deliverAnswer", payload)
}

/** Requests whose answer is stored but not yet delivered, for start-up to try again. */
export function undeliveredAnswers(host: Pick<BotHost, "sql">): string[] {
  return host.sql<{ id: string }>`SELECT id FROM bot_requests
    WHERE status = 'done' AND answer IS NOT NULL AND delivered_at IS NULL`.map((row) => row.id)
}

/** A stored answer cell, or null when this version cannot read it. */
function storedAnswer(cell: string): StoredAnswer | null {
  try {
    return StoredAnswer.safeParse(JSON.parse(cell)).data ?? null
  } catch {
    return null
  }
}
