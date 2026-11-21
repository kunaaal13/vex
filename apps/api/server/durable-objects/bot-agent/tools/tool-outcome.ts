import type { ToolCallOutcome } from "@vex/core/engines/engine"
import { errorMessage } from "@vex/core/utils/errors"

/** Converts execution failures, including interactive setup, into a loggable tool result. */
export async function toolOutcome(run: () => Promise<ToolCallOutcome>): Promise<ToolCallOutcome> {
  try {
    return await run()
  } catch (cause) {
    return { ok: false, output: errorMessage(cause, "The tool failed") }
  }
}

/** Starts an effect only after asynchronous preparation and a fresh cancellation check. */
export async function dispatchAfterPreparation<Ready, Result>(
  signal: AbortSignal,
  prepare: () => Promise<Ready>,
  start: (ready: Ready) => Promise<Result>,
): Promise<Result> {
  signal.throwIfAborted()
  const ready = await prepare()

  signal.throwIfAborted()

  // There is no await between the check and the actual call. Work already handed off cannot be
  // recalled here; preserve its result instead of claiming that Stop undid it.
  return start(ready)
}
