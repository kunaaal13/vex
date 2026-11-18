/**
 * Renderer performance harness: the built web page, the shots harness's fixture API, and headless
 * Chrome driven over the DevTools protocol, so a number here is a real browser's frame and long-task
 * cost rather than a test double's.
 *
 * Run `bun apps/desktop/scripts/perf/run.ts` (builds the page first when it is missing). Each
 * scenario prints one line of measurements and writes `apps/desktop/perf-report.json`.
 *
 * The scenarios:
 * - `long-thread` opens a chat with `LONG_TURNS` turns and reports how long the transcript takes to
 *   reach the screen and how much of that is long task.
 * - `stream` streams a reply at `DELTAS_PER_SECOND` while the page records frame intervals and long
 *   tasks, so a regression in the per-token path shows as dropped frames.
 * - `typing` types into the composer of that long thread and reports key-to-paint latency.
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { type FixtureApi, startFixtureApi } from "../../src/shots/fixture-api"

const app = join(import.meta.dir, "..", "..")
const repo = join(app, "..", "..")
const web = join(repo, "apps", "api", "web")
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const DEBUG_PORT = 9333

/** Turns in the long thread each scenario opens (`PERF_TURNS`, default 60). */
const LONG_TURNS = Number(process.env["PERF_TURNS"] ?? 60)

/** How fast provider deltas reach a browser: one frame every `1000 / DELTAS_PER_SECOND`. */
const DELTAS_PER_SECOND = Number(process.env["PERF_DPS"] ?? 60)

/** Reply length in characters; about what a substantive answer runs to. */
const REPLY_CHARS = 4200

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface WireRecord {
  seq: number
  threadId: number
  turnId: number
  at: number
  event: Record<string, unknown>
}

/** A realistic assistant reply: prose, a list, a table and a code fence. */
function replyText(turns: number, delta: number): string {
  const body = `Turn ${turns}: here is what changed.

The renderer takes the transcript one event at a time and folds it into a projection, then draws every message it holds. That is the shape of the path we are measuring.

- the message list is folded per event
- each row is memoized
- the composer sits above it

| Stage | Cost | Grows with |
| --- | --- | --- |
| fold | linear | transcript |
| parse | tail only | reply length |
| commit | rows changed | rows changed |

\`\`\`ts
export function fold(view: ThreadView, record: EventRecord): ThreadView {
  return { messages: reduce(view.messages, record), running: view.running }
}
\`\`\`

And a closing line that keeps the paragraph count honest, so the delta budget is spread across
prose, a list, a table and a fence the way a real answer spreads it.`

  const text = body.slice(0, REPLY_CHARS) + (delta % 9 === 0 ? "" : "")

  // `PERF_NO_CODE=1` drops the fence, so a run can show what highlighting costs the open.
  return process.env["PERF_NO_CODE"] === "1" ? text.replace(/```[\s\S]*?```/g, "") : text
}

/** A transcript of `LONG_TURNS` turns, each a user message and an answer. */
function longTranscript(): WireRecord[] {
  const records: WireRecord[] = []
  let seq = 0
  let at = Date.now() - LONG_TURNS * 60_000

  for (let turn = 1; turn <= LONG_TURNS; turn += 1) {
    seq += 1
    at += 1_000
    records.push({
      seq,
      threadId: 1,
      turnId: turn,
      at,
      event: {
        type: "user_msg",
        text: `Question ${turn}: why does the chat slow down?`,
        clientId: `perf-${turn}`,
      },
    })
    seq += 1
    at += 1_000
    records.push({
      seq,
      threadId: 1,
      turnId: turn,
      at,
      event: { type: "text", delta: replyText(turn, 0) },
    })
    seq += 1
    at += 1_000
    records.push({ seq, threadId: 1, turnId: turn, at, event: { type: "done" } })
  }

  return records
}

/** What the page measured while it ran the scenario. */
interface PageMetrics {
  frames: number[]
  longTasks: number[]
  elapsed: number
}

const MEASURE = `
(() => {
  const state = { frames: [], longTasks: [], started: 0, running: false }

  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) state.longTasks.push(entry.duration)
  }).observe({ entryTypes: ["longtask"] })

  let last = 0

  function tick(now) {
    if (state.running && last > 0) state.frames.push(now - last)
    last = now
    requestAnimationFrame(tick)
  }

  requestAnimationFrame(tick)

  const rowMarks = { first: 0, last: 0, count: 0, t0: performance.now() }
  new MutationObserver(() => {
    const count = document.querySelectorAll("[data-message-seq]").length
    if (count > 0 && rowMarks.first === 0) rowMarks.first = performance.now() - rowMarks.t0
    if (count > rowMarks.count) { rowMarks.last = performance.now() - rowMarks.t0; rowMarks.count = count }
  }).observe(document, { childList: true, subtree: true })

  window.__perfRows = rowMarks
  window.__perfStart = () => { state.frames = []; state.longTasks = []; last = 0; state.running = true; state.started = performance.now() }
  window.__perfStop = () => { state.running = false; return { frames: state.frames, longTasks: state.longTasks, elapsed: performance.now() - state.started } }
})()
`

/** One page target, spoken to over the DevTools protocol. */
class Page {
  private socket: WebSocket
  private nextId = 1
  private pending = new Map<number, (value: unknown) => void>()

  private constructor(socket: WebSocket) {
    this.socket = socket
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number
        result?: unknown
        error?: { message: string }
      }

      if (typeof message.id !== "number") return

      const resolve = this.pending.get(message.id)

      this.pending.delete(message.id)
      resolve?.(message.error ? new Error(message.error.message) : message.result)
    })
  }

  static async open(url: string): Promise<Page> {
    const socket = new WebSocket(url)

    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true })
      socket.addEventListener("error", () => reject(new Error("The devtools socket refused")), {
        once: true,
      })
    })

    return new Page(socket)
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId

    this.nextId += 1

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, (value) =>
        value instanceof Error ? reject(value) : resolve(value as T),
      )
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate<T>(expression: string): Promise<T> {
    const result = await this.send<{ result: { value: T } }>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })

    return result.result.value
  }

  /** Runs `expression` until it is truthy, so a scenario waits on the page rather than a guess. */
  async waitFor(expression: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      if (await this.evaluate<boolean>(expression)) return

      await sleep(100)
    }

    throw new Error(`The page never satisfied: ${expression}`)
  }

  close(): void {
    this.socket.close()
  }
}

async function launchChrome(profile: string): Promise<void> {
  const chrome = Bun.spawn(
    [
      CHROME,
      "--headless=new",
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--window-size=1440,900",
      "about:blank",
    ],
    { stdout: "ignore", stderr: "ignore" },
  )

  const deadline = Date.now() + 20_000

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)

      if (response.ok) return
    } catch {
      // Chrome has not bound the debugging port yet.
    }

    await sleep(150)
  }

  chrome.kill()

  throw new Error("Chrome did not start")
}

/** A fresh tab on the harness origin, ready for a scenario. */
async function openPage(origin: string): Promise<Page> {
  const created = await fetch(
    `http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(origin)}`,
    {
      method: "PUT",
    },
  )
  const target = (await created.json()) as { webSocketDebuggerUrl: string }
  const page = await Page.open(target.webSocketDebuggerUrl)

  await page.send("Page.enable")
  await page.send("Runtime.enable")
  await page.send("Performance.enable")
  // The measuring script has to outlive the navigation a scenario starts with.
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: MEASURE })

  if (process.env["PERF_REDUCED"] === "1") {
    // The orb animation checks this; a static avatar shows what the animation costs the page.
    await page.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    })
  }

  await page.send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })

  return page
}

function percentile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0

  const sorted = [...values].sort((a, b) => a - b)

  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0
}

function report(label: string, metrics: PageMetrics, loadMs: number, droppedAfter = 32) {
  const dropped = metrics.frames.filter((ms) => ms > droppedAfter).length
  const long = metrics.longTasks.reduce((total, ms) => total + ms, 0)

  console.log(
    `${label}: load=${Math.round(loadMs)}ms frames=${metrics.frames.length} p50=${percentile(metrics.frames, 0.5).toFixed(1)}ms ` +
      `p95=${percentile(metrics.frames, 0.95).toFixed(1)}ms max=${Math.max(0, ...metrics.frames).toFixed(1)}ms ` +
      `dropped=${dropped} longTasks=${metrics.longTasks.length} longTaskMs=${long.toFixed(0)} ` +
      `longestFrame=${Math.max(0, ...metrics.frames).toFixed(1)}ms`,
  )

  return { label, dropped, longTaskMs: Math.round(long), p95: percentile(metrics.frames, 0.95) }
}

/** Opens the chat and waits until its transcript is on screen. */
async function openChat(page: Page, origin: string): Promise<number> {
  const started = performance.now()

  await page.send("Page.navigate", { url: `${origin}/bots/1` })
  await page.waitFor(`document.querySelectorAll("[data-message-seq]").length > 0`, 20_000)

  return performance.now() - started
}

/** Main-thread script milliseconds an open costs, from navigation to a settled screen. */
async function openScript(page: Page): Promise<number> {
  const { metrics } = await page.send<{ metrics: { name: string; value: number }[] }>(
    "Performance.getMetrics",
  )

  return (metrics.find((metric) => metric.name === "ScriptDuration")?.value ?? 0) * 1000
}

async function longThread(fixture: FixtureApi): Promise<PageMetrics & { loadMs: number }> {
  fixture.setEvents(longTranscript())

  const profile = mkdtempSync(join(tmpdir(), "vex-perf-"))

  await launchChrome(profile)

  const page = await openPage(fixture.origin)

  const loadMs = await openChat(page, fixture.origin)
  const rows = await page.evaluate<{ first: number; last: number; count: number }>(
    `window.__perfRows`,
  )

  console.log(
    `rows: first=${Math.round(rows.first)}ms last=${Math.round(rows.last)}ms count=${rows.count}`,
  )

  await sleep(600)
  const openScriptMs = await openScript(page)

  console.log(`openScript=${Math.round(openScriptMs)}ms`)
  // Let the reveal and the first layout settle before measuring what steady state costs.
  await page.evaluate(`window.__perfStart()`)
  await sleep(1_500)
  const metrics = await page.evaluate<PageMetrics>(`window.__perfStop()`)

  page.close()
  rmSync(profile, { recursive: true, force: true })
  await Bun.sleep(200)

  return { ...metrics, loadMs }
}

async function stream(fixture: FixtureApi): Promise<PageMetrics & { loadMs: number }> {
  fixture.setEvents(longTranscript().slice(-6))

  const profile = mkdtempSync(join(tmpdir(), "vex-perf-"))

  await launchChrome(profile)

  const page = await openPage(fixture.origin)

  const loadMs = await openChat(page, fixture.origin)

  await sleep(400)

  const base =
    (await page.evaluate<number>(`document.querySelectorAll("[data-message-seq]").length`)) ?? 0
  const turn = LONG_TURNS + 1
  let seq = base * 100

  await page.evaluate(`window.__perfStart()`)

  const interval = 1000 / DELTAS_PER_SECOND
  const deltas = Math.ceil(REPLY_CHARS / 6)

  fixture.push([
    {
      seq,
      threadId: 1,
      turnId: turn,
      at: Date.now(),
      event: { type: "user_msg", text: "Go on.", clientId: `perf-stream` },
    },
  ])

  const reply = replyText(turn, 0)
  const started = performance.now()

  for (let index = 0; index < deltas; index += 1) {
    seq += 1
    fixture.push([
      {
        seq,
        threadId: 1,
        turnId: turn,
        at: Date.now(),
        event: { type: "text", delta: reply.slice(index * 6, index * 6 + 6) },
      },
    ])

    const ahead = index * interval - (performance.now() - started)

    if (ahead > 0) await sleep(ahead)
  }

  await sleep(400)
  const metrics = await page.evaluate<PageMetrics>(`window.__perfStop()`)

  page.close()
  rmSync(profile, { recursive: true, force: true })
  await Bun.sleep(200)

  return { ...metrics, loadMs }
}

interface ProfileNode {
  id: number
  callFrame: { functionName: string; url: string; lineNumber: number }
  hitCount?: number
}

interface CpuProfile {
  nodes: ProfileNode[]
  samples: number[]
  timeDeltas: number[]
}

/** Self time per function from a CPU profile, largest first. */
function topFunctions(profile: CpuProfile): { where: string; ms: number }[] {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]))
  const totals = new Map<string, number>()

  for (const [index, id] of profile.samples.entries()) {
    const node = byId.get(id)

    if (!node) continue

    const frame = node.callFrame
    const file = frame.url.split("/").slice(-1)[0] ?? ""
    const where = `${frame.functionName || "(anonymous)"} ${file}:${frame.lineNumber}`
    const ms = (profile.timeDeltas[index] ?? 0) / 1000

    totals.set(where, (totals.get(where) ?? 0) + ms)
  }

  return [...totals.entries()]
    .map(([where, ms]) => ({ where, ms }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 18)
}

/** Where the main thread spent its time while a chat opened and while its reply streamed. */
async function profile(fixture: FixtureApi) {
  fixture.setEvents(longTranscript())

  const profileDir = mkdtempSync(join(tmpdir(), "vex-perf-"))

  await launchChrome(profileDir)

  const page = await openPage(fixture.origin)

  await page.send("Profiler.enable")
  await page.send("Profiler.setSamplingInterval", { interval: 200 })
  await page.send("Profiler.start")

  const loadMs = await openChat(page, fixture.origin)

  await sleep(300)
  const stopped = await page.send<{ profile: CpuProfile }>("Profiler.stop")

  page.close()
  rmSync(profileDir, { recursive: true, force: true })
  await Bun.sleep(200)

  console.log(`profile: load=${Math.round(loadMs)}ms`)

  for (const entry of topFunctions(stopped.profile)) {
    console.log(`  ${entry.ms.toFixed(0).padStart(6)}ms  ${entry.where}`)
  }

  return { scenario: "profile", loadMs: Math.round(loadMs), top: topFunctions(stopped.profile) }
}

/** How long one typed character takes to reach the screen, in a chat of `LONG_TURNS` turns. */
async function typing(fixture: FixtureApi): Promise<PageMetrics & { loadMs: number }> {
  fixture.setEvents(longTranscript())

  const dir = mkdtempSync(join(tmpdir(), "vex-perf-"))

  await launchChrome(dir)

  const page = await openPage(fixture.origin)
  const loadMs = await openChat(page, fixture.origin)

  await sleep(300)

  const composer = `document.querySelector('[contenteditable="true"]')`

  await page.evaluate(`(${composer}).focus()`)

  const latencies: number[] = []
  const keys = "The composer should keep up with every keystroke."

  for (const char of keys) {
    const started = await page.evaluate<number>("performance.now()")

    await page.send("Input.insertText", { text: char })
    await page.evaluate(
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
    )
    latencies.push((await page.evaluate<number>("performance.now()")) - started)
  }

  page.close()
  rmSync(dir, { recursive: true, force: true })
  await Bun.sleep(200)

  console.log(
    `typing: load=${Math.round(loadMs)}ms keys=${latencies.length} ` +
      `p50=${percentile(latencies, 0.5).toFixed(1)}ms p95=${percentile(latencies, 0.95).toFixed(1)}ms ` +
      `max=${Math.max(...latencies).toFixed(1)}ms`,
  )

  return { frames: latencies, longTasks: [], elapsed: 0, loadMs }
}

const scenarios = {
  "long-thread": longThread,
  stream,
  profile,
  typing,
  "profile-typing": profileTyping,
  "profile-idle": profileIdle,
  "metrics-typing": metricsTyping,
  "metrics-idle": metricsIdle,
}

/** Where the main thread spends a keystroke in a chat of `LONG_TURNS` turns. */
async function profileTyping(fixture: FixtureApi) {
  fixture.setEvents(longTranscript())

  const dir = mkdtempSync(join(tmpdir(), "vex-perf-"))

  await launchChrome(dir)

  const page = await openPage(fixture.origin)
  const loadMs = await openChat(page, fixture.origin)

  await sleep(300)
  await page.evaluate(`document.querySelector('[contenteditable="true"]').focus()`)

  await page.send("Profiler.enable")
  await page.send("Profiler.setSamplingInterval", { interval: 200 })
  await page.send("Profiler.start")

  for (const char of "The composer should keep up with every keystroke.") {
    await page.send("Input.insertText", { text: char })
    await page.evaluate(
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
    )
  }

  const stopped = await page.send<{ profile: CpuProfile }>("Profiler.stop")

  page.close()
  rmSync(dir, { recursive: true, force: true })
  await Bun.sleep(200)

  const top = topFunctions(stopped.profile)
  const wall = top.reduce((total, entry) => total + entry.ms, 0)
  const idle = top.find((entry) => entry.where.startsWith("(idle)"))?.ms ?? 0

  console.log(
    `profile-typing: load=${Math.round(loadMs)}ms busy=${(wall - idle).toFixed(0)}ms perKey=${((wall - idle) / 49).toFixed(1)}ms`,
  )

  for (const entry of top.slice(0, 12)) {
    console.log(`  ${entry.ms.toFixed(0).padStart(6)}ms  ${entry.where}`)
  }

  return { scenario: "profile-typing", loadMs: Math.round(loadMs), top }
}

/** What the page's main thread does while it sits idle with a chat open. */
async function profileIdle(fixture: FixtureApi) {
  fixture.setEvents(longTranscript())

  const dir = mkdtempSync(join(tmpdir(), "vex-perf-"))

  await launchChrome(dir)

  const page = await openPage(fixture.origin)
  const loadMs = await openChat(page, fixture.origin)

  await sleep(800)
  await page.send("Profiler.enable")
  await page.send("Profiler.setSamplingInterval", { interval: 200 })
  await page.send("Profiler.start")
  await sleep(2_000)
  const stopped = await page.send<{ profile: CpuProfile }>("Profiler.stop")

  page.close()
  rmSync(dir, { recursive: true, force: true })
  await Bun.sleep(200)

  const top = topFunctions(stopped.profile)
  const busy = top.reduce((total, entry) => total + entry.ms, 0)

  console.log(`profile-idle: load=${Math.round(loadMs)}ms busy=${busy.toFixed(0)}ms over 2000ms`)

  for (const entry of top.slice(0, 20)) {
    console.log(`  ${entry.ms.toFixed(0).padStart(6)}ms  ${entry.where}`)
  }

  return { scenario: "profile-idle", loadMs: Math.round(loadMs), top }
}

/** Main-thread script time per second while the chat sits idle with its avatars animating. */
async function metricsIdle(fixture: FixtureApi) {
  fixture.setEvents(longTranscript())

  const dir = mkdtempSync(join(tmpdir(), "vex-perf-"))

  await launchChrome(dir)

  const page = await openPage(fixture.origin)
  const loadMs = await openChat(page, fixture.origin)

  await sleep(Number(process.env["PERF_SETTLE_MS"] ?? 2_500))
  await page.send("Performance.enable")

  const script = async () => {
    const { metrics } = await page.send<{ metrics: { name: string; value: number }[] }>(
      "Performance.getMetrics",
    )

    return metrics.find((metric) => metric.name === "ScriptDuration")?.value ?? 0
  }

  const before = await script()

  await sleep(3_000)

  const after = await script()
  const perSecond = ((after - before) * 1000) / 3

  console.log(`metrics-idle: load=${Math.round(loadMs)}ms script/s=${perSecond.toFixed(0)}ms`)

  page.close()
  rmSync(dir, { recursive: true, force: true })
  await Bun.sleep(200)

  return {
    scenario: "metrics-idle",
    loadMs: Math.round(loadMs),
    scriptPerSecond: Number(perSecond.toFixed(0)),
  }
}

/** Main-thread script, layout and style time per typed key, from the engine's own counters. */
async function metricsTyping(fixture: FixtureApi) {
  fixture.setEvents(longTranscript())

  const dir = mkdtempSync(join(tmpdir(), "vex-perf-"))

  await launchChrome(dir)

  const page = await openPage(fixture.origin)
  const loadMs = await openChat(page, fixture.origin)

  await sleep(Number(process.env["PERF_SETTLE_MS"] ?? 600))
  await page.send("Performance.enable")
  await page.evaluate(`document.querySelector('[contenteditable="true"]').focus()`)

  interface Counters {
    metrics: { name: string; value: number }[]
  }

  const read = async () => {
    const { metrics } = await page.send<Counters>("Performance.getMetrics")
    const of = (name: string) => metrics.find((metric) => metric.name === name)?.value ?? 0

    return {
      script: of("ScriptDuration"),
      layout: of("LayoutDuration"),
      style: of("RecalcStyleDuration"),
      task: of("TaskDuration"),
    }
  }

  const before = await read()
  const keys = "The composer should keep up with every keystroke."

  for (const char of keys) {
    await page.send("Input.insertText", { text: char })
    await page.evaluate(
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
    )
  }

  const after = await read()
  const perKey = (value: keyof typeof before) =>
    (((after[value] - before[value]) * 1000) / keys.length).toFixed(2)
  const result = {
    scriptPerKey: Number(perKey("script")),
    taskPerKey: Number(perKey("task")),
    layoutPerKey: Number(perKey("layout")),
    stylePerKey: Number(perKey("style")),
  }

  console.log(
    `metrics-typing: load=${Math.round(loadMs)}ms script/key=${result.scriptPerKey}ms ` +
      `task/key=${result.taskPerKey}ms layout/key=${result.layoutPerKey}ms style/key=${result.stylePerKey}ms`,
  )

  page.close()
  rmSync(dir, { recursive: true, force: true })
  await Bun.sleep(200)

  return { scenario: "metrics-typing", loadMs: Math.round(loadMs), ...result }
}

/** Scenarios that report in their own shape. */
const custom = new Set<Scenario>([
  "profile",
  "profile-typing",
  "profile-idle",
  "metrics-typing",
  "metrics-idle",
])

type Scenario = keyof typeof scenarios

const chosen = Bun.argv.slice(2).filter((arg): arg is Scenario => arg in scenarios)
const run: Scenario[] = chosen.length > 0 ? chosen : ["long-thread", "stream"]

if (!existsSync(join(web, "index.html"))) {
  console.log("Building the web page first…")
  await Bun.$`bun ${join(app, "..", "api", "scripts", "build-web.ts")}`.cwd(repo)
}

const fixture = await startFixtureApi({ web })

// `PERF_LAG=100` answers every API read 100ms late, the way a real network does.
const lag = Number(process.env["PERF_LAG"] ?? 0)

if (lag > 0) fixture.setLag(lag, "/api/")

const results: unknown[] = []

for (const name of run) {
  if (custom.has(name)) {
    results.push(
      await (scenarios[name] as unknown as (api: FixtureApi) => Promise<object>)(fixture),
    )

    continue
  }

  const measured = await scenarios[name](fixture)
  const { loadMs, ...metrics } = measured as PageMetrics & { loadMs: number }

  results.push({ scenario: name, ...report(name, metrics, loadMs) })
}

writeFileSync(join(tmpdir(), "vex-perf-report.json"), JSON.stringify(results, null, 2))

await fixture.stop()
process.exit(0)
