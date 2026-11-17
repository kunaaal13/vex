import type { ToolCallOutcome } from "@vex/core/engines/engine"
import { errorMessage } from "@vex/core/shared/errors"

/** Converts execution failures, including interactive setup, into a loggable tool result. */
export async function toolOutcome(run: () => Promise<ToolCallOutcome>): Promise<ToolCallOutcome> {
  try {
    return await run()
  } catch (cause) {
    return { ok: false, output: errorMessage(cause, "The tool failed") }
  }
}
