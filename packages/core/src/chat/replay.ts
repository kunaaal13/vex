import type { EventRecord } from "@vex/core/chat/events"
import type { FileDiff } from "@vex/core/engines/events"
import { checkpointWireRef } from "@vex/core/engines/events"
import { isUndefined } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"

import { capText, toolText } from "./tool-calls"

/**
 * What a browser gets of the event log: the same records, made small. Pure. Folding the result
 * with the browser's reducers gives the same chat as folding every stored event.
 */

/** About how many chat bubbles a chat opens with; each "Load earlier" adds as many (whole turns). */
export const WINDOW_MESSAGES = 200

/** How much of a tool call's input or output rides on its event; the rest loads when its chip opens. */
export const TOOL_PREVIEW_CHARS = 600

/**
 * How much of each side of a file diff rides on its event. A CLI's edit can carry both versions of
 * a whole file, which is the densest thing a coding day streams into the transcript; the chip's
 * diff view asks for the whole call when it opens.
 */
export const DIFF_PREVIEW_CHARS = 2_000

/** A tool body as a capped text preview, or null when it is short enough to send whole. */
function previewOf(value: JsonValue): string | null {
  const text = toolText(value)

  return text.length > TOOL_PREVIEW_CHARS ? capText(text, TOOL_PREVIEW_CHARS) : null
}

/** Each side of a diff cut to its preview, or null when every diff is already that small. */
function previewDiffs(diffs: readonly FileDiff[] | undefined): FileDiff[] | null {
  if (!diffs) return null

  let changed = false
  const previewed = diffs.map((diff) => {
    const oldText = diff.oldText === null ? null : capText(diff.oldText, DIFF_PREVIEW_CHARS)
    const newText = capText(diff.newText, DIFF_PREVIEW_CHARS)

    if (oldText === diff.oldText && newText === diff.newText) return diff

    changed = true

    return { ...diff, oldText, newText }
  })

  return changed ? previewed : null
}

/**
 * One record as a browser gets it: a long tool input or output becomes a preview, and a change
 * set loses its patches, each marked `clipped`.
 */
export function forBrowser(record: EventRecord): EventRecord {
  const { event } = record

  if (event.type === "tool_start") {
    const preview = previewOf(event.input)
    const diffs = previewDiffs(event.diffs)

    if (preview === null) return diffs === null ? record : { ...record, event: { ...event, diffs } }

    return {
      ...record,
      clipped: true,
      event: { ...event, input: preview, ...(diffs === null ? {} : { diffs }) },
    }
  }

  if (event.type === "tool_end") {
    const preview = previewOf(event.output)
    const diffs = previewDiffs(event.diffs)

    if (preview === null) return diffs === null ? record : { ...record, event: { ...event, diffs } }

    return {
      ...record,
      clipped: true,
      event: { ...event, output: preview, ...(diffs === null ? {} : { diffs }) },
    }
  }

  // Patches load when the Changes panel opens (`changesPatch`); the files and counts ride along.
  if (event.type === "changes") {
    const change = event.turnRef ? { ...event, turnRef: checkpointWireRef(event.turnRef) } : event

    if (event.patch || event.chatPatch) {
      return { ...record, clipped: true, event: { ...change, patch: "", chatPatch: "" } }
    }

    if (change !== event) return { ...record, event: change }
  }

  return record
}

/** Context gauges: the browser keeps only the newest (`nextContext`). */
const isGauge = (record: EventRecord) =>
  record.event.type === "context" ||
  (record.event.type === "usage" && !isUndefined(record.event.contextTokens))

/** Text or a user message clears the thinking indicator's reasoning, so earlier reasoning is moot. */
const clearsReasoning = (record: EventRecord) =>
  record.event.type === "text" || record.event.type === "user_msg"

/**
 * One thread's records, oldest first, compacted for a browser replay: a run of `text` deltas
 * becomes one record (at the run's first seq, so the bubble keeps its identity), reasoning before
 * the last text or user message is dropped, only the newest gauge stays, a turn's plans fold into
 * its first (newest entries), and tool bodies are clipped (`forBrowser`). Seqs stay increasing; the
 * caller reports the newest raw seq separately as the resume cursor.
 */
export function compactRecords(records: readonly EventRecord[]): EventRecord[] {
  const lastClear = records.findLastIndex(clearsReasoning)
  const lastGauge = records.findLastIndex(isGauge)
  const planIndex = new Map<number, number>()
  const out: EventRecord[] = []

  for (const [index, record] of records.entries()) {
    const { event } = record

    if (event.type === "reasoning" && index < lastClear) continue

    if (event.type === "usage" && isUndefined(event.contextTokens)) continue

    if (isGauge(record) && index !== lastGauge) continue

    const previous = out.at(-1)
    const previousEvent = previous?.event

    if (
      event.type === "text" &&
      previous?.turnId === record.turnId &&
      previousEvent?.type === "text"
    ) {
      out[out.length - 1] = {
        ...previous,
        event: { ...previousEvent, delta: previousEvent.delta + event.delta },
      }

      continue
    }

    const plan = event.type === "plan" ? planIndex.get(record.turnId) : undefined
    const first = plan === undefined ? undefined : out[plan]

    if (plan !== undefined && first) {
      out[plan] = { ...first, event }

      continue
    }

    if (event.type === "plan") planIndex.set(record.turnId, out.length)

    out.push(forBrowser(record))
  }

  return out
}
