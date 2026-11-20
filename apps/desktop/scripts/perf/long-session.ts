import assert from "node:assert/strict"

import type { EventRecord } from "@vex/core/chat/events"
import { z } from "zod"

import type { FixtureApi } from "../../src/shots/fixture-api"
import { measureMainThread, percentile } from "./browser-metrics"
import type { ChromePage } from "./chrome"
import {
  inView,
  longTaskTotal,
  record,
  type Report,
  retainedHeap,
  ROWS,
  SCROLLER,
  waitFor,
} from "./harness"

const TURNS = 1200
const LIVE_TURNS = 6
const LIVE_DELTAS = 30
const READ_EVERY = 4

const lastReply = (turn: number) => `Long session reply ${turn} is complete.`

/**
 * A long chat: every turn a question and a markdown reply, every fourth with a file read between
 * them, so the transcript carries the event mix a working session builds up.
 */
export function longSessionTranscript(): EventRecord[] {
  const records: EventRecord[] = []
  const append = (turn: number, event: EventRecord["event"]) =>
    records.push(record(records.length + 1, turn, event))

  for (let turn = 1; turn <= TURNS; turn++) {
    append(turn, {
      type: "user_msg",
      text: `Long session question ${turn}.`,
      clientId: `long-${turn}`,
    })

    if (turn % READ_EVERY === 0) {
      const callId = `read-${turn}`

      append(turn, {
        type: "tool_start",
        callId,
        name: "read_file",
        input: { path: `src/${turn}.ts` },
        kind: "read",
      })
      append(turn, { type: "tool_end", callId, output: `export const turn = ${turn}\n`, ok: true })
    }

    append(turn, {
      type: "text",
      delta: [
        `Turn ${turn} walks through the change.`,
        "- read the projection\n- fold the event\n- paint the row",
        "```ts\nexport const steps = 3\n```",
        lastReply(turn),
      ].join("\n\n"),
    })
    append(turn, { type: "done" })
  }

  return records
}

/** Installs a page promise that settles once `marker` is in the transcript and painted. */
const awaitMarker = (marker: string) => `(window.__perfDelta = new Promise((resolve) => {
  const start = performance.now()
  const view = ${SCROLLER}
  const settle = (ms) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(ms < 0 ? ms : performance.now() - start)))
  const timeout = setTimeout(() => (observer.disconnect(), settle(-1)), 5000)
  const observer = new MutationObserver(() => {
    if (!view.textContent.includes(${JSON.stringify(marker)})) return
    observer.disconnect()
    clearTimeout(timeout)
    settle(0)
  })
  observer.observe(view, { childList: true, subtree: true, characterData: true })
}), true)`

const countMutations = `(() => {
  window.__perfMutations = 0
  window.__perfMutationObserver = new MutationObserver((records) => {
    window.__perfMutations += records.length
  })
  window.__perfMutationObserver.observe(${SCROLLER}, { childList: true, subtree: true, characterData: true, attributes: true })
  return true
})()`

const stopCounting = "(window.__perfMutationObserver.disconnect(), window.__perfMutations)"

async function streamTurns(page: ChromePage, fixture: FixtureApi, firstSeq: number) {
  const latencies: number[] = []
  let seq = firstSeq

  for (let turn = TURNS + 1; turn <= TURNS + LIVE_TURNS; turn++) {
    const question = `Live question ${turn}.`

    await page.evaluate(awaitMarker(question), z.boolean())
    fixture.publish([
      record(seq++, turn, { type: "user_msg", text: question, clientId: `live-${turn}` }),
    ])
    const asked = await page.evaluate("window.__perfDelta", z.number())

    assert.ok(asked >= 0, `${question} never painted`)

    for (let delta = 1; delta <= LIVE_DELTAS; delta++) {
      const marker = `live ${turn}.${delta}`

      await page.evaluate(awaitMarker(marker), z.boolean())
      fixture.publish([
        record(seq++, turn, { type: "text", delta: `The stream keeps going with ${marker} ` }),
      ])
      const latency = await page.evaluate("window.__perfDelta", z.number())

      assert.ok(latency >= 0, `delta ${marker} never painted`)
      latencies.push(latency)
    }

    fixture.publish([record(seq++, turn, { type: "done" })])
  }

  return latencies
}

const dom = z.object({ rows: z.number(), nodes: z.number() })
const readDom = (page: ChromePage) =>
  page.evaluate(`({ rows: ${ROWS}.length, nodes: ${SCROLLER}.querySelectorAll("*").length })`, dom)

/**
 * Opens a 1,200-turn chat and streams six more replies of thirty deltas each: what one delta
 * costs the main thread and the DOM, how fast it paints, and the JS heap the session retains.
 */
export async function longSession(
  page: ChromePage,
  url: string,
  fixture: FixtureApi,
  firstSeq: number,
  report: Report,
) {
  const reply = `Array.from(${ROWS}).find((row) => row.textContent.includes(${JSON.stringify(lastReply(TURNS))}))`
  const before = performance.now()

  await page.send("Page.navigate", { url })
  await waitFor(page, "document.readyState === 'complete'", "long session load")
  await waitFor(page, inView(reply), "long session tail in view")
  const openMs = Math.round(performance.now() - before)

  await Bun.sleep(300)
  const openHeapBytes = await retainedHeap(page)

  report("long-session", {
    openMs,
    ...(await readDom(page)),
    longTaskMs: await longTaskTotal(page),
    openHeapBytes,
  })

  const longTasksBefore = await longTaskTotal(page)
  let latencies: number[] = []

  await page.evaluate(countMutations, z.boolean())
  const work = await measureMainThread(page, async () => {
    latencies = await streamTurns(page, fixture, firstSeq)
  })
  const mutations = await page.evaluate(stopCounting, z.number())
  const deltas = latencies.length
  const perDelta = (ms: number) => Math.round((ms / deltas) * 100) / 100

  await Bun.sleep(300)
  const streamedHeapBytes = await retainedHeap(page)

  report("long-stream", {
    deltas,
    perDeltaScriptMs: perDelta(work.scriptMs),
    perDeltaTaskMs: perDelta(work.taskMs),
    perDeltaLayoutMs: perDelta(work.layoutMs),
    perDeltaStyleMs: perDelta(work.styleMs),
    deltaToPaintP50Ms: percentile(latencies, 0.5),
    deltaToPaintP95Ms: percentile(latencies, 0.95),
    mutationsPerDelta: Math.round((mutations / deltas) * 10) / 10,
    longTaskMs: (await longTaskTotal(page)) - longTasksBefore,
    ...(await readDom(page)),
    streamedHeapBytes,
    streamGrowthHeapBytes: streamedHeapBytes - openHeapBytes,
  })
}

/** The seq after the long session's last recorded event, where live events continue. */
export const nextSeq = (events: readonly EventRecord[]) => (events.at(-1)?.seq ?? 0) + 1
