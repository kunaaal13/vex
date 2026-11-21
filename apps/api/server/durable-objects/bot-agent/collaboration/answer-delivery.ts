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

// Waits after each attempt; the last wake also cleans up an unconfirmed final attempt.
const ANSWER_RETRY_DELAY_MS = [5_000, 30_000, 120_000]

/** Marks only the callback's own request done and stores its answer in that same write. */
export function storeAnswer(
  host: Pick<BotHost, "sql">,
  request: { id: string; status: string; client_id: string | null },
  answer: StoredAnswer,
): boolean {
  const [settled] = host.sql`UPDATE bot_requests SET status = 'done',
    answer = ${JSON.stringify(answer)}, delivered_at = NULL, answer_due_at = ${Date.now()}
    WHERE id = ${request.id} AND status = ${request.status} AND client_id IS ${request.client_id}
    RETURNING id`

  return settled !== undefined
}

/** Retry the same answer, never the turn, with a durable attempt limit and deadline. */
export async function deliverStoredAnswer(
  host: Pick<BotHost, "sql" | "schedule">,
  payload: { id: string },
  handOver: (delivery: AnswerDelivery, deadline: number) => Promise<void>,
): Promise<void> {
  const [row] = host.sql<{
    from_bot_id: number
    task_id: string
    answer: string
    created_at: number
    answer_attempts: number
    answer_due_at: number | null
  }>`SELECT from_bot_id, task_id, answer, created_at, answer_attempts, answer_due_at
    FROM bot_requests WHERE id = ${payload.id} AND status = 'done'
      AND delivered_at IS NULL AND answer IS NOT NULL`

  if (!row) return

  const answer = storedAnswer(row.answer)
  const now = Date.now()
  const deadline = row.created_at + DELEGATION_DEADLINE_MS
  const delay = ANSWER_RETRY_DELAY_MS[row.answer_attempts]

  if (!answer || deadline <= now || delay === undefined) {
    clearAnswer(host, payload.id)

    return
  }

  if (row.answer_due_at !== null && row.answer_due_at > now) {
    await scheduleAnswer(host, payload, row.answer_due_at)

    return
  }

  const next = Math.min(deadline, now + delay)
  const [claimed] = host.sql`UPDATE bot_requests SET answer_attempts = answer_attempts + 1,
    answer_due_at = ${next} WHERE id = ${payload.id} AND status = 'done'
      AND delivered_at IS NULL AND answer IS NOT NULL AND answer_attempts = ${row.answer_attempts}
      AND answer_due_at IS ${row.answer_due_at} RETURNING id`

  if (!claimed) return

  const armed = await scheduleAnswer(host, payload, next)

  try {
    if (Date.now() < deadline)
      await handOver({ fromBotId: row.from_bot_id, taskId: row.task_id, answer }, deadline)

    clearAnswer(host, payload.id)
  } catch {
    // A missing acknowledgement can mean it arrived; the requester's task ID deduplicates.
    if (!armed) await scheduleAnswer(host, payload, next)
  }
}

function clearAnswer(host: Pick<BotHost, "sql">, id: string): void {
  host.sql`UPDATE bot_requests SET answer = NULL, delivered_at = ${Date.now()},
    answer_due_at = NULL WHERE id = ${id} AND delivered_at IS NULL`
}

async function scheduleAnswer(
  host: Pick<BotHost, "schedule">,
  payload: { id: string },
  when: number,
): Promise<boolean> {
  try {
    await host.schedule(new Date(when), "deliverAnswer", payload)

    return true
  } catch {
    console.warn("Could not schedule a delegation answer receipt check")

    return false
  }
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
