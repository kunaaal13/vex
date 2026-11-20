import type { EventRecord } from "@vex/core/chat/events"
import { z } from "zod"

import type { ChromePage } from "./chrome"

/** The open chat's transcript scroller. */
export const SCROLLER = "document.querySelector('[aria-label=\"Conversation\"]')"

/** Every mounted transcript row. */
export const ROWS = 'document.querySelectorAll("[data-message-seq]")'

/** One scenario's measured values, keyed by metric name. */
export type ScenarioData = Record<string, number | boolean | null>

/** Records one scenario's measurements for the current run. */
export type Report = (scenario: string, data: ScenarioData) => void

/** One chat event at `seq`, timestamped one second apart so ordering stays readable. */
export function record(
  seq: number,
  turnId: number,
  event: EventRecord["event"],
  threadId = 1,
): EventRecord {
  return { seq, turnId, event, threadId, at: 1_750_000_000_000 + seq * 1000 }
}

function headlessDiagnostic(page: ChromePage) {
  return page.evaluate("document.body?.innerText.slice(0, 450) ?? ''", z.string())
}

/** Polls a page expression until it is truthy, failing with the page's text after ten seconds. */
export async function waitFor(page: ChromePage, expression: string, label: string) {
  const before = performance.now()

  while (performance.now() - before < 10_000) {
    const ready = await page.evaluate(`Boolean(${expression})`, z.boolean())

    if (ready) return

    await Bun.sleep(30)
  }

  throw new Error(`${label} timed out. Page text: ${await headlessDiagnostic(page)}`)
}

/** A page expression: whether `row` overlaps the visible part of `scroller`. */
export const inView = (row: string, scroller = SCROLLER) => `(() => {
  const item = ${row}
  const viewport = ${scroller}
  if (!item || !viewport) return false
  const here = item.getBoundingClientRect()
  const view = viewport.getBoundingClientRect()
  return here.bottom > view.top && here.top < view.bottom
})()`

/** Presses and releases one key through DevTools input. */
export async function press(page: ChromePage, key: string, virtualKey: number, modifiers = 0) {
  const options = { key, windowsVirtualKeyCode: virtualKey, modifiers }

  await page.send("Input.dispatchKeyEvent", { ...options, type: "keyDown" })
  await page.send("Input.dispatchKeyEvent", { ...options, type: "keyUp" })
}

const heapUsage = z.object({ usedSize: z.number() })

/** The page's live JS heap after a forced garbage collection, in bytes. */
export async function retainedHeap(page: ChromePage) {
  // One collection can leave garbage that a finalizer or weak reference freed only afterwards.
  await page.send("HeapProfiler.collectGarbage")
  await page.send("HeapProfiler.collectGarbage")
  const { usedSize } = heapUsage.parse(await page.send("Runtime.getHeapUsage"))

  return Math.round(usedSize)
}

/** Long tasks the page observed since it loaded, summed in milliseconds. */
export function longTaskTotal(page: ChromePage) {
  return page.evaluate(
    "Math.round(window.__perfLongTasks.reduce((sum, value) => sum + value, 0))",
    z.number(),
  )
}
