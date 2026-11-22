import { classifyAttemptFailure, type AttemptFailure } from "@vex/core/chat/attempt-failure"
import { isMachineOutput, showableText } from "@vex/core/chat/reply-text"
import {
  classifyUserError,
  isEdgeBlocked,
  type FailedEngine,
  userErrorText,
} from "@vex/core/chat/user-errors"
import type { EngineStream } from "@vex/core/engines/engine"
import type { EngineEvent } from "@vex/core/engines/events"
import type { EngineChoice } from "@vex/core/engines/status"

/** A failed attempt holds its terminal effects until no fallback takes over. */
export type Attempt =
  | { kind: "ended"; outcome: "done" | "error" }
  | { kind: "failed"; failure: AttemptFailure; settle: () => Promise<"done" | "error"> }

interface StreamLog {
  append: (event: EngineEvent) => void
  unfinished: (message: string) => void
  /** Says what the gate did, showing a pending question only in the terminal reply. */
  speak: () => void
}

/**
 * Streams a single API reply, withholding a terminal provider failure and any text that is really a
 * tool call. A provider that puts a raw JSON fragment in the text channel would otherwise reach the
 * chat as the reply, so the fragment is held while it is still one and dropped when it is.
 */
export async function apiAttempt(
  stream: EngineStream,
  engine: FailedEngine,
  log: StreamLog,
  signal?: AbortSignal,
): Promise<Attempt> {
  let held = ""
  let streamingText = false

  /** Writes text still held back, unless it turned out to be machine output. */
  const release = () => {
    const rest = held

    held = ""

    if (rest && !isMachineOutput(rest)) log.append({ type: "text", delta: rest })
  }

  for await (const event of stream) {
    signal?.throwIfAborted()

    if (event.type === "text") {
      if (streamingText) {
        log.append(event)

        continue
      }

      const shown = showableText(held, event.delta)

      held = shown.held
      streamingText = shown.show.trim() !== ""

      if (shown.show) log.append({ type: "text", delta: shown.show })

      continue
    }

    release()
    streamingText = false

    if (event.type === "error") {
      return {
        kind: "failed",
        failure: classifyAttemptFailure(event.message, engine, Date.now()),
        settle: async () => {
          const error = classifyUserError(event.message, engine)
          const shown =
            error.kind === "unknown" ? { ...error, message: "This reply stopped early." } : error

          // Only show a pending question in the final reply. A fallback may still answer this one.
          log.speak()
          log.append({ type: "error", message: userErrorText(shown) })

          return "error"
        },
      }
    }

    if (event.type === "done") {
      log.speak()
      log.append(event)

      return { kind: "ended", outcome: "done" }
    }

    log.append(event)
  }

  signal?.throwIfAborted()
  release()

  // The stream ended without saying it was done. What the gate did still happened, so it is said
  // here too, before the error that closes the reply.
  log.speak()
  log.unfinished("The engine stopped without finishing")

  return { kind: "ended", outcome: "error" }
}

interface CliLog {
  /** Says what the gate did, then closes the turn's reply. */
  done: () => void
  limit: (limit: { resetsAt: number; estimated: boolean }) => Promise<void>
  edge: () => Promise<void>
}

/** Interprets this CLI attempt's reply (some CLIs report failures as normal chat text). */
export async function cliAttempt(
  reply: string,
  label: string,
  log: CliLog,
  stopReason?: string,
): Promise<Attempt> {
  const failure =
    reply.length < 400 && /usage limit/i.test(reply)
      ? classifyAttemptFailure(reply, { label, subscription: true }, Date.now())
      : null

  if (failure?.presentation.kind === "limit") {
    const { limit } = failure.presentation

    return {
      kind: "failed",
      failure,
      settle: async () => {
        log.done()
        await log.limit(limit)

        return "error"
      },
    }
  }

  if (reply.length < 600 && isEdgeBlocked(reply)) {
    log.done()
    await log.edge()

    return { kind: "ended", outcome: "error" }
  }

  if (stopReason === "max_tokens" || stopReason === "max_turn_requests") {
    throw new Error("The CLI stopped before finishing its reply. Send another message to continue.")
  }

  if (stopReason === "refusal") throw new Error("The CLI declined to finish this reply.")

  if (stopReason === "cancelled") throw new Error("The CLI stopped before finishing its reply.")

  log.done()

  return { kind: "ended", outcome: "done" }
}

/** Rechecks stops after the async account lookup, before handing off work. */
export async function checkTurnDispatch(
  stop: AbortController,
  disabled: () => Promise<boolean>,
): Promise<void> {
  if (!stop.signal.aborted) {
    const blocked = await disabled()

    if (!blocked && !stop.signal.aborted) return
  }

  stop.abort()

  throw new Error("Account disabled")
}

/** Runs attempts in order; BotAgent decides and records every engine switch. */
export async function runAttempts(
  first: EngineChoice,
  run: (choice: EngineChoice) => Promise<Attempt>,
  fallback: (choice: EngineChoice, failure: AttemptFailure) => Promise<EngineChoice | null>,
): Promise<"done" | "error"> {
  let choice = first

  for (;;) {
    const attempt = await run(choice)

    if (attempt.kind === "ended") return attempt.outcome

    const next = await fallback(choice, attempt.failure)

    if (!next) return attempt.settle()

    choice = next
  }
}
