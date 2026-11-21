import { ThreadIdInput } from "@vex/core/chat/schema"
import { SetLimitResumeInput, type UsageLimit } from "@vex/core/engines/limit-schema"
import { type ServerMessage } from "@vex/core/protocol/bot-socket"
import { turnOfClientId } from "@vex/server/chat/history-store"
import { openTurnOf } from "@vex/server/chat/thread-store"

import { startUserTurn } from "../conversation/events"
import { pushInbox } from "../conversation/inbox"
import type { BotHost } from "../host"

/** Engine usage limits: holding a chat's queue until the reset, then carrying on. */

/** The chat's current usage limit, if it hit one. */
export function limitState(host: BotHost, input: ThreadIdInput): UsageLimit | null {
  const { threadId } = ThreadIdInput.parse(input)

  return limitOf(host, threadId)
}

/** Whether the bot carries on by itself when the chat's limit lifts. */
export function setLimitResume(host: BotHost, input: SetLimitResumeInput): void {
  const { threadId, on } = SetLimitResumeInput.parse(input)

  host.sql`UPDATE usage_limits SET auto_resume = ${on ? 1 : 0} WHERE thread_id = ${threadId}`
  publishLimit(host, threadId)
}

/** Forgets the chat's limit (the user will retry or switch engines themselves). */
export function dismissLimit(host: BotHost, input: ThreadIdInput): void {
  const { threadId } = ThreadIdInput.parse(input)

  host.sql`DELETE FROM usage_limits WHERE thread_id = ${threadId}`
  publishLimit(host, threadId)
}

/** Records a limit, holds the chat's queue, and schedules the bot to carry on when it lifts. */
export async function hitLimit(
  host: BotHost,
  threadId: number,
  engine: string,
  limit: { resetsAt: number; estimated: boolean },
): Promise<void> {
  host.sql`INSERT OR REPLACE INTO usage_limits
    (thread_id, engine, resets_at, estimated, auto_resume, created_at)
    VALUES (${threadId}, ${engine}, ${limit.resetsAt}, ${limit.estimated ? 1 : 0}, 1, ${Date.now()})`
  host.state.pausedQueues.add(threadId)
  publishLimit(host, threadId)
  // A little after the reset, so the engine has really lifted it.
  await host.schedule(new Date(limit.resetsAt + 30_000), "resumeAfterLimit", {
    threadId,
    resetsAt: limit.resetsAt,
  })
}

/** Scheduled: the limit lifted. Unless the user turned it off, the bot picks up where it stopped. */
export async function resumeAfterLimit(
  host: BotHost,
  payload: { threadId: number; resetsAt: number },
): Promise<void> {
  const { threadId } = payload
  const limit = limitOf(host, threadId)

  // Dismissed, replaced by a later limit, or already lifted by a reply.
  if (!limit || limit.resetsAt !== payload.resetsAt) return

  host.sql`DELETE FROM usage_limits WHERE thread_id = ${threadId}`
  publishLimit(host, threadId)

  // The limit lifted, but only explicit resume may retry a failed durable closure.
  if (host.state.pendingClosures.has(threadId)) return

  host.state.pausedQueues.delete(threadId)

  if (!limit.autoResume || openTurnOf(host.storage, threadId)) {
    await host.drainQueue(threadId)

    return
  }

  const clientId = `limit:${threadId}:${limit.resetsAt}`

  if (turnOfClientId(host.storage, clientId) !== null) return

  // Admitted now; the turn runs on after this alarm returns, so it holds up no other schedule.
  const turnId = startUserTurn(
    host,
    threadId,
    "Your usage limit has reset. Carry on where you stopped.",
    clientId,
    "synthetic",
  )

  host.waitUntil(host.runTurn(threadId, turnId))
}

export function limitOf(host: BotHost, threadId: number): UsageLimit | null {
  const [row] = host.sql<{
    engine: string
    resets_at: number
    estimated: number
    auto_resume: number
  }>`SELECT engine, resets_at, estimated, auto_resume FROM usage_limits WHERE thread_id = ${threadId}`

  return row
    ? {
        engine: row.engine,
        resetsAt: row.resets_at,
        estimated: row.estimated === 1,
        autoResume: row.auto_resume === 1,
      }
    : null
}

export function publishLimit(host: BotHost, threadId: number): void {
  const message: ServerMessage = { type: "limit", threadId, limit: limitOf(host, threadId) }

  host.broadcast(JSON.stringify(message))
  pushInbox(host)
}
