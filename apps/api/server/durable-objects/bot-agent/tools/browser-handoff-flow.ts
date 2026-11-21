import type { TeachRecording } from "@vex/core/browser/teach-recorder"
import type { CardDecision } from "@vex/core/chat/events"
import type { BrowserHandoff } from "@vex/server/browser/browser-tabs"

export interface HandoffChoice {
  decision: CardDecision
  reason: string | null
}

interface HandoffSteps {
  prepare(): Promise<unknown>
  startRecording?: () => Promise<((captureHistory: boolean) => Promise<TeachRecording>) | null>
  historyIndex(): Promise<number>
  handOver(): Promise<HandoffChoice>
}

/** Fences new browser effects during async setup and always releases the recording it owns. */
export async function runBrowserHandoff(signal: AbortSignal, steps: HandoffSteps) {
  let stopRecording: ((captureHistory: boolean) => Promise<TeachRecording>) | null = null
  let recording: TeachRecording | null = null
  let from = 0
  let choice: HandoffChoice | undefined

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
    if (stopRecording) {
      const captureHistory = !signal.aborted && choice?.decision === "allow"
      const stopped = await stopRecording(captureHistory).catch(() => null)

      if (captureHistory) recording = stopped
    }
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

/** The local card does not transfer native browser control by itself. */
export async function confirmBrowserHandoff(
  signal: AbortSignal,
  handoff: BrowserHandoff | undefined,
): Promise<HandoffChoice> {
  signal.throwIfAborted()

  if (!handoff) return { decision: "deny", reason: "The Live View handoff did not start." }

  handoff.finish(true)

  const ended = await handoff.result

  signal.throwIfAborted()

  if (ended !== "unsupported" && !ended.success) {
    return { decision: "deny", reason: ended.reason }
  }

  if (!handoff.isCurrent()) return { decision: "deny", reason: "The browser tab closed." }

  return { decision: "allow", reason: null }
}
