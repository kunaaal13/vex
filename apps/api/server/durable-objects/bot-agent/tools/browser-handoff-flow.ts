import type { TeachRecording } from "@vex/core/browser/teach-recorder"
import type { CardDecision } from "@vex/core/chat/events"

export interface HandoffChoice {
  decision: CardDecision
  reason: string | null
}

interface HandoffSteps {
  prepare(): Promise<unknown>
  startRecording?: () => Promise<(() => Promise<TeachRecording>) | null>
  historyIndex(): Promise<number>
  handOver(): Promise<HandoffChoice>
}

/** Fences new browser effects during async setup and always releases the recording it owns. */
export async function runBrowserHandoff(signal: AbortSignal, steps: HandoffSteps) {
  let stopRecording: (() => Promise<TeachRecording>) | null = null
  let recording: TeachRecording | null = null
  let from = 0
  let choice: HandoffChoice

  try {
    signal.throwIfAborted()
    await steps.prepare()
    signal.throwIfAborted()

    if (steps.startRecording) {
      stopRecording = await steps.startRecording()

      if (!stopRecording) throw new Error("This tab already has a recording.")

      signal.throwIfAborted()
    }

    from = await steps.historyIndex().catch(() => 0)
    signal.throwIfAborted()
    choice = await steps.handOver()
  } finally {
    if (stopRecording) recording = await stopRecording().catch(() => null)
  }

  signal.throwIfAborted()

  return { from, choice, recording }
}

/** The expiry alarm may yield; its completion does not authorize a stopped handoff. */
export async function launchPreparedHandoff(
  signal: AbortSignal,
  schedule: () => Promise<void>,
  launch: () => void,
): Promise<void> {
  signal.throwIfAborted()
  await schedule()
  signal.throwIfAborted()
  launch()
}
