import { classifyAttemptFailure, type AttemptFailure } from "@vex/core/chat/attempt-failure"
import { isEdgeBlocked, type FailedEngine } from "@vex/core/chat/user-errors"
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
}

/** Streams a single API reply, withholding only a terminal provider failure. */
export async function apiAttempt(
  stream: EngineStream,
  engine: FailedEngine,
  log: StreamLog,
): Promise<Attempt> {
  for await (const event of stream) {
    if (event.type === "error") {
      return {
        kind: "failed",
        failure: classifyAttemptFailure(event.message, engine, Date.now()),
        settle: async () => {
          log.append(event)

          return "error"
        },
      }
    }

    log.append(event)

    if (event.type === "done") return { kind: "ended", outcome: "done" }
  }

  log.unfinished("The engine stopped without finishing")

  return { kind: "ended", outcome: "error" }
}

interface CliLog {
  done: () => void
  limit: (limit: { resetsAt: number; estimated: boolean }) => Promise<void>
  edge: () => Promise<void>
}

/** Interprets this CLI attempt's reply (some CLIs report failures as normal chat text). */
export async function cliAttempt(reply: string, label: string, log: CliLog): Promise<Attempt> {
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

  log.done()

  if (reply.length < 600 && isEdgeBlocked(reply)) {
    await log.edge()

    return { kind: "ended", outcome: "error" }
  }

  return { kind: "ended", outcome: "done" }
}

/** Rechecks stops after the async account lookup, before handing work to a CLI. */
export async function checkCliDispatch(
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
