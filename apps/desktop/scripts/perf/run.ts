/**
 * The renderer benchmark: run it on each revision to compare builds, or with `--check` to fail
 * when a metric grows past its checked-in baseline. The desktop README lists the flags.
 */
import assert from "node:assert/strict"
import { cpus } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"

import type { EventRecord } from "@vex/core/chat/events"
import { errorMessage } from "@vex/core/shared/errors"
import { z } from "zod"

import { type FixtureApi, startFixtureApi } from "../../src/shots/fixture-api"
import {
  Baseline,
  baselineFrom,
  checkAgainst,
  formatCheck,
  formatSummary,
  type ScenarioReport,
  summarizeRuns,
} from "./baseline"
import { coldOpenMetrics, measureFrames, measureMainThread, percentile } from "./browser-metrics"
import { type ChromePage, withChrome } from "./chrome"
import { profileMainThread } from "./cpu-profile"
import { expandedDiff, largeDiffTranscript } from "./expanded-diff"
import { inView, press, record, ROWS, type ScenarioData, SCROLLER, waitFor } from "./harness"
import { longSession, longSessionTranscript, nextSeq } from "./long-session"

const ROOT = join(import.meta.dir, "../../../..")
const WEB = join(ROOT, "apps/api/web")
const TURNS = 400
const SIDE_TURNS = 100
const CODING_VIEW_INTERVAL = 20
const { values: flags } = parseArgs({
  options: {
    coding: { type: "boolean", default: false },
    "expect-windowing": { type: "boolean", default: false },
    profile: { type: "boolean", default: false },
    check: { type: "boolean", default: false },
    "update-baseline": { type: "boolean", default: false },
    runs: { type: "string" },
    warmup: { type: "string" },
    baseline: { type: "string", default: join(import.meta.dir, "baseline.json") },
    verbose: { type: "boolean", default: false },
  },
})
// A check measures the same full suite its baseline was written from.
const GATED = flags.check || flags["update-baseline"]
const EXPECT_WINDOWING = GATED || flags["expect-windowing"]
const CODING = GATED || flags.coding
const PROFILE = flags.profile
// Timings only compare on the machine that wrote the baseline, so the baseline names it.
const HOST = `${process.platform} ${process.arch}, ${cpus()[0]?.model ?? "unknown CPU"}`
const RUNS = z.coerce
  .number()
  .int()
  .min(1)
  .parse(flags.runs ?? (GATED ? 5 : 1))
const WARMUP = z.coerce
  .number()
  .int()
  .min(0)
  .parse(flags.warmup ?? (GATED ? 1 : 0))
const CHAT = "/bots/1?thread=1"
const COMPOSER = `document.querySelector('[data-slot="prompt-editor"] [contenteditable="true"]')`
const seqOf = (turn: number) => turn * 3 - 2
const question = (turn: number) => `Benchmark question ${turn} ends here.`
const userRow = (turn: number) => `document.querySelector('[data-message-seq="${seqOf(turn)}"]')`

const installDesktopFind = `
  if (!new URLSearchParams(location.search).has("perfWeb")) {
    const listeners = new Set()
    const accessibilityListeners = new Set()
    let accessibilityEnabled = false
    window.__perfAccessibility = (enabled) => {
      accessibilityEnabled = enabled
      for (const listener of accessibilityListeners) listener(enabled)
    }
    window.kriyabotDesktop = {
      platform: "darwin",
      version: "perf",
      apiOrigin: location.origin,
      setTheme: async () => undefined,
      setBadge: async () => undefined,
      setWindowBlur: async () => undefined,
      planUsage: async () => [],
      notify: async () => undefined,
      onNavigate: () => () => undefined,
      runner: { status: async () => null, onStatus: () => () => undefined },
      update: { ready: async () => null, onReady: () => () => undefined },
      accessibility: {
        read: async () => accessibilityEnabled,
        onChange: (listener) => {
          accessibilityListeners.add(listener)
          return () => accessibilityListeners.delete(listener)
        },
      },
      find: {
        start: async ({ text, forward }) => {
          const matches = window.find(text, false, !forward, true) ? 1 : 0
          window.__perfFindMatches = matches
          for (const listener of listeners) listener({ matches, activeMatchOrdinal: matches })
        },
        stop: async () => window.getSelection()?.removeAllRanges(),
        onResult: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
    }
  }
  Object.defineProperty(window, "__perfLongTasks", { value: [] })
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) window.__perfLongTasks.push(entry.duration)
  }).observe({ entryTypes: ["longtask"] })
`

function transcript(): EventRecord[] {
  const records: EventRecord[] = []

  for (let turn = 1; turn <= TURNS; turn++) {
    const seq = seqOf(turn)
    const reply = [
      `Reply ${turn} gives the renderer a real markdown workload.`,
      "- fold the incoming event\n- render the visible message",
      "| stage | cost |\n| --- | --- |\n| paint | visible rows |",
      "```ts\nexport const frames = 60\n```",
    ].join("\n\n")

    records.push(
      record(seq, turn, { type: "user_msg", text: question(turn), clientId: `perf-${turn}` }),
      record(seq + 1, turn, { type: "text", delta: reply }),
      record(seq + 2, turn, { type: "done" }),
    )
  }

  return records
}

function codingTranscript(): EventRecord[] {
  const records: EventRecord[] = []
  const append = (turn: number, event: EventRecord["event"]) =>
    records.push(record(records.length + 1, turn, event))

  for (let turn = 1; turn <= TURNS; turn++) {
    const path = `src/check-${turn}.ts`
    const edit = `edit-${turn}`

    append(turn, { type: "user_msg", text: `Update ${path}.`, clientId: `coding-${turn}` })
    append(turn, {
      type: "tool_start",
      callId: edit,
      name: "edit_file",
      input: { path },
      kind: "edit",
    })
    append(turn, {
      type: "tool_end",
      callId: edit,
      output: "Updated the check.",
      ok: true,
      diffs: [
        {
          path,
          oldText: "export const checked = false\n",
          newText: "export const checked = true\n",
        },
      ],
    })

    if (turn % CODING_VIEW_INTERVAL === 0) {
      const view = `view-${turn}`

      append(turn, {
        type: "approval",
        cardId: view,
        action: "render_html",
        detail: "Show the build summary.",
      })
      append(turn, { type: "answer", cardId: view, decision: "allow" })
      append(turn, { type: "tool_start", callId: view, name: "render_html", input: {} })
      append(turn, {
        type: "tool_end",
        callId: view,
        output: "Rendered the build summary.",
        ok: true,
        view: {
          title: `Build summary ${turn}`,
          html: "<p>build checks passed.</p><table><tr><th>check</th><th>status</th></tr><tr><td>types</td><td>passed</td></tr></table>",
        },
      })
    }

    append(turn, {
      type: "text",
      delta: `Coding check ${turn} is complete.\n\n\`\`\`ts\nexport const checked = true\n\`\`\``,
    })
    append(turn, { type: "done" })
  }

  return records
}

async function openChat(page: ChromePage, url: string, turn: number) {
  const before = performance.now()

  await page.send("Page.navigate", { url })
  await waitFor(page, "document.readyState === 'complete'", "load")
  await waitFor(page, inView(userRow(turn)), `visible turn ${turn}`)

  return Math.round(performance.now() - before)
}

async function rowTop(page: ChromePage, turn: number) {
  return page.evaluate(
    `${userRow(turn)}.getBoundingClientRect().top - ${SCROLLER}.getBoundingClientRect().top`,
    z.number(),
  )
}

const counts = z.object({
  rows: z.number(),
  longTaskMs: z.number(),
  resources: z.number(),
  decodedJsBytes: z.number(),
})

async function stats(page: ChromePage) {
  return page.evaluate(
    `({
    rows: ${ROWS}.length,
    longTaskMs: Math.round(window.__perfLongTasks.reduce((sum, value) => sum + value, 0)),
    resources: performance.getEntriesByType("resource").length,
    decodedJsBytes: performance.getEntriesByType("resource")
      .filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
      .reduce((sum, entry) => sum + entry.decodedBodySize, 0),
  })`,
    counts,
  )
}

// The current run's scenarios; each run starts a fresh list.
let reports: ScenarioReport[] = []

function report(scenario: string, data: ScenarioData) {
  reports.push({ scenario, data })

  if (RUNS === 1 || flags.verbose) console.log(JSON.stringify({ scenario, ...data }))
}

async function optionallyProfile<T>(page: ChromePage, label: string, exercise: () => Promise<T>) {
  if (!PROFILE) return exercise()

  const { result, ...profile } = await profileMainThread(page, exercise)

  console.log(JSON.stringify({ scenario: `${label}-cpu-profile`, ...profile }))

  return result
}

async function publishReply(fixture: FixtureApi, halfway?: () => Promise<void>) {
  const turn = TURNS + 1
  const seq = seqOf(turn)

  fixture.publish([
    record(seq, turn, { type: "user_msg", text: question(turn), clientId: "perf-live" }),
  ])

  for (let index = 1; index <= 40; index++) {
    fixture.publish([record(seq + index, turn, { type: "text", delta: `live delta ${index} ` })])

    if (index === 20 && halfway) await halfway()
    else await Bun.sleep(25)
  }

  fixture.publish([record(seq + 41, turn, { type: "done" })])
}

async function typeInComposer(page: ChromePage) {
  const draft = "Keep the composer responsive while I type."
  const latencies: number[] = []

  await waitFor(page, COMPOSER, "chat composer")
  await page.evaluate(`(${COMPOSER}.focus(), true)`, z.boolean())

  const work = await measureMainThread(page, async () => {
    for (const text of draft) {
      const before = await page.evaluate("performance.now()", z.number())

      await page.send("Input.insertText", { text })
      const after = await page.evaluate(
        `new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))
        )`,
        z.number(),
      )

      latencies.push(after - before)
    }
  })

  await waitFor(page, `${COMPOSER}.textContent === ${JSON.stringify(draft)}`, "typed draft")
  report("typing", {
    ...work,
    inputCount: latencies.length,
    scriptedInputToFrameP50Ms: percentile(latencies, 0.5),
    scriptedInputToFrameP95Ms: percentile(latencies, 0.95),
  })
}

const streamedReply = (delta: number) =>
  `Array.from(${ROWS}).find((row) => row.textContent.includes('live delta ${delta}'))`

async function followStream(page: ChromePage, fixture: FixtureApi) {
  const frames = await measureFrames(page, async () => {
    await publishReply(fixture, () =>
      waitFor(page, inView(streamedReply(20)), "mid-stream reply in view"),
    )
    await waitFor(page, inView(streamedReply(40)), "live tail reply in view")
    await waitFor(
      page,
      `(() => {
        const view = ${SCROLLER}
        return view.scrollHeight - view.clientHeight - view.scrollTop <= 8
      })()`,
      "follow the streamed reply to the bottom",
    )
  })

  assert.ok(frames.sampledFrames > 0, "the browser should paint frames during the stream")
  report("stream-follow", { ...frames, tailVisible: true })
}

async function codingChat(page: ChromePage, url: string) {
  const before = performance.now()
  const reply = `Array.from(${ROWS}).find((row) => row.textContent.includes("Coding check ${TURNS} is complete."))`
  const frame = `document.querySelector('iframe[title="Build summary ${TURNS}"]')`

  await page.send("Page.navigate", { url })
  await waitFor(page, "document.readyState === 'complete'", "coding chat load")
  await waitFor(page, `${frame}?.classList.contains("opacity-100")`, "sandboxed view ready")
  await waitFor(page, inView(reply), "last coding reply in view")

  const dom = await page.evaluate(
    `({
      nodes: ${SCROLLER}.querySelectorAll("*").length,
      viewFrames: ${SCROLLER}.querySelectorAll('iframe').length,
    })`,
    z.object({ nodes: z.number(), viewFrames: z.number() }),
  )

  if (EXPECT_WINDOWING) {
    assert.ok(dom.viewFrames <= 8, `expected at most 8 mounted view frames, got ${dom.viewFrames}`)
  }

  report("coding", {
    openMs: Math.round(performance.now() - before),
    finalReplyVisible: true,
    ...dom,
    ...(await stats(page)),
  })
}

async function windowingModes(page: ChromePage, url: string) {
  await openChat(page, url, TURNS)
  await waitFor(page, `${ROWS}.length < 80`, "initial transcript window")
  await page.evaluate("(window.__perfAccessibility(true), true)", z.boolean())
  await waitFor(page, `${ROWS}.length === 800`, "accessibility full transcript")
  await page.evaluate("(window.__perfAccessibility(false), true)", z.boolean())
  await waitFor(page, `${ROWS}.length < 80`, "window after accessibility mode")

  await press(page, "Tab", 9)
  await waitFor(page, `${ROWS}.length === 800`, "keyboard full transcript")

  await openChat(page, url, TURNS)
  await waitFor(page, `${ROWS}.length < 80`, "window after navigation")
  await page.evaluate(
    `(() => {
    const selection = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(${userRow(TURNS)}.querySelector("p"))
    selection.removeAllRanges()
    selection.addRange(range)
    return true
  })()`,
    z.boolean(),
  )
  await waitFor(page, `${ROWS}.length === 800`, "selection full transcript")
  await page.evaluate(`(${SCROLLER}.scrollTop = 0)`, z.number())
  const selection = await page.evaluate("window.getSelection().toString()", z.string())

  assert.ok(selection.includes(question(TURNS)), "scrolling should keep the selected text")
  report("windowing-modes", { accessibility: true, keyboard: true, selection: true })
}

async function sideChatWindowing(page: ChromePage, url: string) {
  const actions = `document.querySelector('button[aria-label="More chat actions"]')`
  const item = `Array.from(document.querySelectorAll("button")).find((button) => button.textContent.trim() === "Open side chat")`
  const side = `document.querySelector('section[aria-label="Side conversation"]')`
  const rows = `${side}?.querySelectorAll("[data-message-seq]").length`
  const tail = `${side}?.querySelector('[data-message-seq="${seqOf(SIDE_TURNS) + 1}"]')`
  const atWindowedTail = `${rows} > 0 && ${rows} < 80 && ${side}.scrollTop > 0 && ${inView(tail, side)}`

  await openChat(page, url, TURNS)
  await waitFor(page, actions, "chat actions")
  await page.evaluate(`(${actions}.click(), true)`, z.boolean())
  await waitFor(page, item, "side chat action")
  await page.evaluate(`(${item}.click(), true)`, z.boolean())
  await waitFor(page, atWindowedTail, "side chat tail with bounded rows")

  const windowedRows = await page.evaluate(rows, z.number())

  await page.evaluate("(window.__perfAccessibility(true), true)", z.boolean())
  await waitFor(page, `${rows} === ${SIDE_TURNS * 2}`, "side chat accessible full transcript")
  await page.evaluate("(window.__perfAccessibility(false), true)", z.boolean())
  await waitFor(page, atWindowedTail, "side chat tail after accessibility mode")
  report("side-chat", { windowedRows, accessibleRows: SIDE_TURNS * 2, reachedTail: true })
}

/** One pass over every scenario in a fresh fixture API and browser. */
async function runSuite(): Promise<ScenarioReport[]> {
  reports = []
  const events = transcript()
  const thread = { events, fromTurn: 1 }
  const fixture = EXPECT_WINDOWING
    ? await startFixtureApi({
        web: WEB,
        thread,
        sideThread: {
          events: events
            .slice(0, SIDE_TURNS * 3)
            .map(({ seq, turnId, event }) => record(seq, turnId, event, 3)),
          fromTurn: 1,
        },
      })
    : await startFixtureApi({ web: WEB, thread })
  const url = fixture.origin + CHAT

  try {
    await withChrome(async (page) => {
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: installDesktopFind })

      const beforeOpen = fixture.requests.length
      const openMs = await optionallyProfile(page, "open", () => openChat(page, url, TURNS))

      await Bun.sleep(300)
      const openStats = await stats(page)
      const media = await coldOpenMetrics(page)
      const apiRequests = fixture.requests
        .slice(beforeOpen)
        .filter((path) => path.startsWith("/api/")).length

      if (EXPECT_WINDOWING)
        assert.ok(openStats.rows < 80, "long chats should mount only nearby rows")

      report("open", { openMs, ...openStats, ...media, apiRequests })

      const beforeScroll = await stats(page)
      const scroll = await page.evaluate(
        `new Promise((resolve) => {
      const view = ${SCROLLER}
      const start = performance.now()
      let previous = start
      let slowFrames = 0
      let avatarDeferred = false
      function tick(now) {
        const elapsed = now - start
        if (now - previous > 32) slowFrames++
        previous = now
        if (!avatarDeferred && elapsed > 100 && elapsed < 900) {
          avatarDeferred = Boolean(view.querySelector('[data-message-seq] > span[aria-hidden="true"]:empty'))
        }
        view.scrollTop = Math.round((view.scrollHeight - view.clientHeight) * Math.max(0, 1 - elapsed / 1000))
        if (elapsed < 1000) requestAnimationFrame(tick)
        else resolve({ slowFrames, avatarDeferred })
      }
      requestAnimationFrame(tick)
    })`,
        z.object({ slowFrames: z.number(), avatarDeferred: z.boolean() }),
      )

      await waitFor(page, inView(userRow(1)), "scroll to first turn")
      const scrollStats = await stats(page)
      const position = await page.evaluate(
        `(() => {
        const box = ${COMPOSER}?.getBoundingClientRect()
        const sequences = Array.from(${ROWS}, (row) => Number(row.dataset.messageSeq))

        return {
          composerVisible: Boolean(box && box.top >= 0 && box.bottom <= window.innerHeight + 1),
          increasing: sequences.every((seq, index) => index === 0 || seq > sequences[index - 1]),
        }
      })()`,
        z.object({ composerVisible: z.boolean(), increasing: z.boolean() }),
      )

      assert.ok(
        position.composerVisible,
        "the composer should stay visible at the start of the chat",
      )
      assert.ok(position.increasing, "scrolling should keep transcript rows in sequence")
      report("scroll-back", {
        ...scroll,
        ...scrollStats,
        ...position,
        longTaskMs: scrollStats.longTaskMs - beforeScroll.longTaskMs,
      })

      if (EXPECT_WINDOWING) {
        assert.equal(
          scroll.avatarDeferred,
          true,
          "rapid scrolling should defer decorative canvases",
        )
        await waitFor(
          page,
          `${SCROLLER}.scrollTop <= 1 && ${SCROLLER}.querySelector('[data-message-seq="2"] canvas')`,
          "avatar after scrolling settles",
        )

        await openChat(page, url, TURNS)
        const rail = "document.querySelector('[aria-label=\"Conversation outline\"]')"
        const firstMark = 'document.getElementById("conversation-mark-1")'

        await waitFor(page, rail, "conversation outline")
        await page.evaluate(`(${rail}.scrollTop = 0)`, z.number())
        await waitFor(page, firstMark, "first outline mark")
        await page.evaluate(`(${firstMark}.click(), true)`, z.boolean())
        await waitFor(page, inView(userRow(1)), "outline jump to an unmounted message")
        report("outline", { revealed: true })
      }

      const middle = 200
      const jumpMs = await openChat(page, url + `&at=${seqOf(middle)}`, middle)

      await Bun.sleep(150)
      report("jump", { jumpMs, ...(await stats(page)) })

      const anchor = await rowTop(page, middle)

      await publishReply(fixture)

      const shift = Math.abs((await rowTop(page, middle)) - anchor)

      assert.ok(shift <= 8, `streaming moved the reading position by ${shift}px`)
      await page.evaluate(`(${SCROLLER}.scrollTop = ${SCROLLER}.scrollHeight)`, z.number())
      await waitFor(
        page,
        "document.body.textContent.includes('live delta 40')",
        "updated transcript",
      )
      report("stream-hold", { shift, ...(await stats(page)) })

      await openChat(page, url, TURNS)
      const beforeFind = (await stats(page)).rows

      await press(page, "f", 70, 4)
      const field = "document.querySelector('[aria-label=\"Find in chat\"]')"

      await waitFor(page, field, "desktop find field")
      await page.send("Input.insertText", { text: question(1) })
      await waitFor(page, "window.__perfFindMatches === 1", "Chromium finding the first turn")
      const whileFinding = (await stats(page)).rows

      await press(page, "Escape", 27)
      await waitFor(page, `!${field}`, "find close")

      if (EXPECT_WINDOWING) await waitFor(page, `${ROWS}.length < 80`, "window after closing find")

      report("desktop-find", { beforeFind, whileFinding, found: true })

      await openChat(page, url + "&perfWeb=1", TURNS)
      const found = await page.evaluate(
        `window.find(${JSON.stringify(question(1))}, false, false, true)`,
        z.boolean(),
      )

      assert.equal(found, true, "web find should reach offscreen loaded messages")
      report("web-find", { found })

      if (EXPECT_WINDOWING) await windowingModes(page, url)

      thread.fromTurn = 201
      await openChat(page, url, TURNS)
      await page.evaluate(`(${SCROLLER}.scrollTop = 0)`, z.number())
      await waitFor(page, inView(userRow(thread.fromTurn)), "first loaded turn")
      const beforePrepend = await rowTop(page, thread.fromTurn)
      const earlier = `Array.from(${SCROLLER}.querySelectorAll("button")).find((button) => button.textContent.trim() === "Load earlier messages")`

      await waitFor(page, earlier, "older history button")
      await page.evaluate(`(${earlier}.click(), true)`, z.boolean())
      await waitFor(
        page,
        `!${earlier} && ${inView(userRow(thread.fromTurn))}`,
        "older history prepended",
      )
      await Bun.sleep(150)
      const prependShift = Math.round(
        Math.abs((await rowTop(page, thread.fromTurn)) - beforePrepend),
      )

      if (EXPECT_WINDOWING)
        assert.ok(
          prependShift <= 8,
          `older history moved the reading position by ${prependShift}px`,
        )

      report("prepend", {
        shift: prependShift,
        anchorPreserved: prependShift <= 8,
        ...(await stats(page)),
      })

      thread.fromTurn = 1
      await openChat(page, url, TURNS)
      await Bun.sleep(350)
      const idle = await optionallyProfile(page, "idle", () =>
        measureMainThread(page, () => Bun.sleep(1000)),
      )

      report("idle", idle)
      await optionallyProfile(page, "typing", () => typeInComposer(page))
      await followStream(page, fixture)

      if (EXPECT_WINDOWING) await sideChatWindowing(page, url)

      if (CODING) {
        thread.events = codingTranscript()
        await codingChat(page, url)
        thread.events = largeDiffTranscript()
        await expandedDiff(page, url, report)
      }

      thread.events = longSessionTranscript()
      await longSession(page, url, fixture, nextSeq(thread.events), report)
    })
  } finally {
    await fixture.stop()
  }

  return reports
}

async function chromeVersion() {
  return withChrome((page) =>
    page.evaluate("navigator.userAgent.match(/Chrome\\/([\\d.]+)/)?.[1] ?? 'unknown'", z.string()),
  )
}

async function readBaseline(path: string) {
  const file = Bun.file(path)
  const exists = await file.exists()

  if (!exists) throw new Error(`No baseline at ${path}. Write one with --update-baseline.`)

  return Baseline.parse(await file.json())
}

if (PROFILE && GATED)
  throw new Error("--profile slows the page; run it without --check or --update-baseline.")

await Bun.$`bun apps/api/scripts/build-web.ts`.cwd(ROOT).quiet()

const runs: ScenarioReport[][] = []

for (let index = 0; index < WARMUP + RUNS; index++) {
  const warmup = index < WARMUP
  const label = warmup ? `warmup ${index + 1}/${WARMUP}` : `run ${index - WARMUP + 1}/${RUNS}`

  if (RUNS > 1 || WARMUP > 0) console.error(`renderer benchmark: ${label}`)

  const run = await runSuite().catch(async (cause: unknown) => {
    // A gate runs the suite six times, so one flaky assertion gets one more try; a second
    // failure is real.
    if (!GATED) throw cause

    console.error(`renderer benchmark: retrying ${label}: ${errorMessage(cause, "the run failed")}`)

    return runSuite()
  })

  if (!warmup) runs.push(run)
}

const summaries = summarizeRuns(runs)

if (RUNS > 1) console.log(formatSummary(summaries))

if (flags["update-baseline"]) {
  const baseline = baselineFrom(summaries, `${HOST}, Chrome ${await chromeVersion()}`, RUNS)

  await Bun.write(flags.baseline, JSON.stringify(baseline, null, 2) + "\n")
  console.log(`\nWrote ${Object.keys(baseline.metrics).length} metrics to ${flags.baseline}.`)
}

if (flags.check) {
  const baseline = await readBaseline(flags.baseline)
  const { rows, failed } = checkAgainst(baseline, summaries)

  if (!baseline.machine.startsWith(HOST))
    console.warn(`\nThe baseline was measured on ${baseline.machine}; timings may not compare.`)

  console.log(`\n${formatCheck(rows)}`)

  if (failed) {
    console.error(
      "\nRenderer benchmark regressed: a median grew past baseline × (1 + tolerance), or a metric disappeared. Fix it, or rerun with --update-baseline if the change is intended.",
    )
    process.exit(1)
  }

  console.log("\nRenderer benchmark is within its baseline.")
}
