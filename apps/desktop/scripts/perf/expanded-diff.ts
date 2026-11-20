import assert from "node:assert/strict"

import type { EventRecord } from "@vex/core/chat/events"
import { z } from "zod"

import { measureMainThread } from "./browser-metrics"
import type { ChromePage } from "./chrome"
import { inView, longTaskTotal, record, type Report, ROWS, SCROLLER, waitFor } from "./harness"

const PATH = "src/large-module.ts"
const FILE_LINES = 1500
const CHANGE_EVERY = 12
const REPLY = "The large refactor is applied."
const SUMMARY = `Array.from(document.querySelectorAll("details > summary")).find((summary) => summary.textContent.includes("large-module.ts"))`
const DETAILS = `${SUMMARY}?.parentElement`
const SHADOW = `${DETAILS}?.querySelector("diffs-container")?.shadowRoot`

function largeFile(edited: boolean) {
  const lines: string[] = []

  for (let line = 1; line <= FILE_LINES; line++) {
    const changed = edited && line % CHANGE_EVERY === 0

    lines.push(
      changed
        ? `export const value${line} = computeValue(${line}, { cached: true, label: "line ${line}" })`
        : `export const value${line} = computeValue(${line}, { cached: false })`,
    )
  }

  return lines.join("\n") + "\n"
}

/** A short coding chat whose last turn edits one large file, with its whole diff in the event. */
export function largeDiffTranscript(): EventRecord[] {
  const records: EventRecord[] = []
  const append = (turn: number, event: EventRecord["event"]) =>
    records.push(record(records.length + 1, turn, event))

  for (let turn = 1; turn <= 3; turn++) {
    append(turn, { type: "user_msg", text: `Warm-up question ${turn}.`, clientId: `diff-${turn}` })
    append(turn, { type: "text", delta: `Warm-up answer ${turn}.` })
    append(turn, { type: "done" })
  }

  append(4, { type: "user_msg", text: `Refactor ${PATH}.`, clientId: "diff-large" })
  append(4, {
    type: "tool_start",
    callId: "large",
    name: "edit_file",
    input: { path: PATH },
    kind: "edit",
  })
  append(4, {
    type: "tool_end",
    callId: "large",
    output: "Updated the module.",
    ok: true,
    diffs: [{ path: PATH, oldText: largeFile(false), newText: largeFile(true) }],
  })
  append(4, { type: "text", delta: REPLY })
  append(4, { type: "done" })

  return records
}

const renderedDiff = z.object({
  firstRenderMs: z.number(),
  diffLines: z.number(),
  diffNodes: z.number(),
})

/**
 * Opens a chat with one large edit, then expands its diff and scrolls through it: the open's
 * long tasks and the lines the closed row already rendered, the expand until its lines paint,
 * then a steady one-and-a-half-second scroll from the diff's top to its bottom.
 */
export async function expandedDiff(page: ChromePage, url: string, report: Report) {
  const reply = `Array.from(${ROWS}).find((row) => row.textContent.includes(${JSON.stringify(REPLY)}))`
  const before = performance.now()

  await page.send("Page.navigate", { url })
  await waitFor(page, "document.readyState === 'complete'", "diff chat load")
  await waitFor(page, inView(reply), "large diff reply in view")
  await waitFor(page, SUMMARY, "large edit row")
  const openMs = Math.round(performance.now() - before)

  // The closed row still mounts its diff, so its render lands after the reply paints.
  await Bun.sleep(1500)
  report("diff-open", {
    openMs,
    collapsedDiffLines: await page.evaluate(
      `${SHADOW}?.querySelectorAll("[data-line]").length ?? 0`,
      z.number(),
    ),
    longTaskMs: await longTaskTotal(page),
  })

  const longTasksBefore = await longTaskTotal(page)
  let rendered: z.infer<typeof renderedDiff> | undefined
  const work = await measureMainThread(page, async () => {
    rendered = await page.evaluate(
      `new Promise((resolve, reject) => {
        const start = performance.now()
        ${SUMMARY}.click()
        function poll() {
          const lines = ${SHADOW}?.querySelectorAll("[data-line]").length ?? 0
          if (performance.now() - start > 10000) return reject(new Error("diff lines never painted"))
          if (lines === 0) return requestAnimationFrame(poll)
          requestAnimationFrame(() => requestAnimationFrame(() => resolve({
            firstRenderMs: Math.round(performance.now() - start),
            diffLines: ${SHADOW}.querySelectorAll("[data-line]").length,
            diffNodes: ${SHADOW}.querySelectorAll("*").length,
          })))
        }
        requestAnimationFrame(poll)
      })`,
      renderedDiff,
    )
  })

  assert.ok(rendered, "the expanded diff should report its first render")
  report("diff-expand", {
    ...rendered,
    scriptMs: work.scriptMs,
    taskMs: work.taskMs,
    layoutMs: work.layoutMs,
    styleMs: work.styleMs,
    longTaskMs: (await longTaskTotal(page)) - longTasksBefore,
  })

  const longTasksBeforeScroll = await longTaskTotal(page)
  let scroll: { slowFrames: number; frameGapP95Ms: number } | undefined
  const scrollWork = await measureMainThread(page, async () => {
    scroll = await page.evaluate(
      `new Promise((resolve) => {
        const view = ${SCROLLER}
        const box = ${DETAILS}.getBoundingClientRect()
        const from = view.scrollTop + box.top - view.getBoundingClientRect().top
        const to = Math.max(from, from + box.height - view.clientHeight)
        const gaps = []
        const start = performance.now()
        let previous = start
        function tick(now) {
          const elapsed = now - start
          gaps.push(now - previous)
          previous = now
          view.scrollTop = Math.round(from + (to - from) * Math.min(1, elapsed / 1500))
          if (elapsed < 1500) return requestAnimationFrame(tick)
          gaps.sort((a, b) => a - b)
          resolve({
            slowFrames: gaps.filter((gap) => gap > 32).length,
            frameGapP95Ms: Math.round(gaps[Math.ceil(gaps.length * 0.95) - 1] * 10) / 10,
          })
        }
        requestAnimationFrame(tick)
      })`,
      z.object({ slowFrames: z.number(), frameGapP95Ms: z.number() }),
    )
  })

  assert.ok(scroll, "the diff scroll should report its frames")
  report("diff-scroll", {
    ...scroll,
    scriptMs: scrollWork.scriptMs,
    layoutMs: scrollWork.layoutMs,
    styleMs: scrollWork.styleMs,
    longTaskMs: (await longTaskTotal(page)) - longTasksBeforeScroll,
  })
}
