// The highlighting client's behaviour around the worker thread: which block reaches it, which
// one it skips, when the markup comes from the cache, and where it goes when there is no worker.
// The worker is stood in for by a class installed as the page's `Worker`, which answers only when
// the test says so, so request ordering is the test's to choose.

import { afterEach, describe, expect, it } from "bun:test"

import { CODE_THEMES } from "./code-theme"
import {
  cachedHighlightHtml,
  highlightBlock,
  highlightHtml,
  retainHighlightWorker,
  streamingHighlightIntervalMs,
  type HighlightJob,
  type HighlightResult,
} from "./syntax-highlight"

/** The `themes` option Shiki reads: the pair alone, never the code theme's display name. */
const GITHUB = { light: CODE_THEMES.github.light, dark: CODE_THEMES.github.dark }

type WorkerListener = (event: { data: HighlightResult }) => void

/** The page's Worker for these tests: it records what it was given and answers on command. */
class TestWorker {
  static started: TestWorker[] = []

  readonly posted: HighlightJob[] = []
  terminated = false

  private readonly listeners = new Map<string, WorkerListener[]>()

  constructor() {
    TestWorker.started.push(this)
  }

  postMessage(job: HighlightJob): void {
    this.posted.push(job)
  }

  terminate(): void {
    this.terminated = true
  }

  addEventListener(type: string, listener: WorkerListener): void {
    const listeners = this.listeners.get(type) ?? []

    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  /** Answers the newest request, as tokenising it would have. */
  answer(html: string | null): void {
    const job = this.posted.at(-1)

    if (!job) throw new Error("nothing was posted to answer")

    this.emit("message", { id: job.id, html, ms: 1 })
  }

  fail(): void {
    this.emit("error", { id: 0, html: null, ms: 0 })
  }

  private emit(type: string, data: HighlightResult): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ data })
  }
}

function lastStarted(): TestWorker {
  const worker = TestWorker.started.at(-1)

  if (!worker) throw new Error("the highlighting worker was never started")

  return worker
}

function installWorker(): void {
  Object.defineProperty(globalThis, "Worker", {
    value: TestWorker,
    configurable: true,
    writable: true,
  })
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  Reflect.deleteProperty(globalThis, "Worker")
})

describe("highlighting a code block", () => {
  it("keeps a growing block inside a sane re-highlight interval", () => {
    const short = streamingHighlightIntervalMs(400)
    const long = streamingHighlightIntervalMs(90_000)

    expect(short).toBeGreaterThanOrEqual(160)
    expect(long).toBeGreaterThan(short)
    expect(long).toBeLessThanOrEqual(1_000)
  })

  it("tokenises on the worker thread, then answers the same block from the cache", async () => {
    installWorker()

    const release = retainHighlightWorker()
    const code = "const total = items.length"
    const first = highlightHtml("ts", "github", code, new AbortController().signal)
    const worker = lastStarted()

    expect(worker.posted.map((job) => job.code)).toEqual([code])

    worker.answer("<div>one</div>")

    expect(await first).toBe("<div>one</div>")
    expect(cachedHighlightHtml("ts", "github", code)).toBe("<div>one</div>")
    expect(await highlightHtml("ts", "github", code, new AbortController().signal)).toBe(
      "<div>one</div>",
    )
    expect(worker.posted).toHaveLength(1)

    release()
  })

  it("skips the block that moved on instead of tokenising it", async () => {
    installWorker()

    const release = retainHighlightWorker()
    const controller = new AbortController()
    const first = highlightHtml("ts", "github", "const a = 1", new AbortController().signal)
    const worker = lastStarted()
    const withdrew = highlightHtml("ts", "github", "const b = 2", controller.signal)

    controller.abort()

    const third = highlightHtml("ts", "github", "const c = 3", new AbortController().signal)

    expect(await withdrew).toBeNull()

    worker.answer("<div>a</div>")

    // The next turn goes to the block still waiting, never to the one that withdrew.
    expect(worker.posted.at(-1)?.code).toBe("const c = 3")
    expect(worker.posted.map((job) => job.code)).not.toContain("const b = 2")

    worker.answer("<div>c</div>")

    expect(await first).toBe("<div>a</div>")
    expect(await third).toBe("<div>c</div>")

    release()
  })

  it("stops the worker once the last block unmounts", async () => {
    installWorker()

    const release = retainHighlightWorker()
    const pending = highlightHtml("ts", "github", "const d = 4", new AbortController().signal)
    const worker = lastStarted()

    release()

    // The release is a task, not a synchronous teardown: a block mounting again in the same
    // commit (React's strict mode) keeps the thread it already has.
    expect(worker.terminated).toBe(false)

    await nextTask()

    expect(worker.terminated).toBe(true)
    expect(await pending).toBeNull()
  })

  // Last: a page that has lost its worker never starts another one.
  it("tokenises on this thread when the worker cannot answer", async () => {
    installWorker()

    const release = retainHighlightWorker()
    const code = "const e = 5"
    // The default code theme: its two themes come from `@pierre/theme` as their own modules.
    const pending = highlightHtml("ts", "pierre", code, new AbortController().signal)

    lastStarted().fail()

    const html = await pending

    expect(html).toContain('class="shiki')
    expect(cachedHighlightHtml("ts", "pierre", code)).toBe(html)

    release()
  })
})

describe("highlightBlock", () => {
  it("produces dual-theme markup for the pair it was asked for", async () => {
    const code = "const total = items.reduce((sum, item) => sum + item.price, 0)\n"
    const { html } = await highlightBlock({ id: 1, code, language: "ts", themes: GITHUB })

    // Shiki's own wrapper, so the stylesheet that maps `--shiki-dark` finds the pair it names.
    expect(html).toStartWith(
      `<pre class="shiki shiki-themes ${GITHUB.light} ${GITHUB.dark}" style="background-color:`,
    )
    expect(html).toEndWith("</code></pre>")

    // Every token carries a light colour and its dark partner, which is what lets one block paint
    // in either theme; a block with none of that shape was never tokenised.
    const paired = html?.match(/color:#[0-9A-F]{6};--shiki-dark:#[0-9A-F]{6}/g) ?? []

    expect(paired.length).toBeGreaterThan(3)

    // The words of the line are their own spans rather than one plain run.
    for (const word of ["const", "total", "reduce", "sum"]) expect(html).toContain(`${word}</span>`)
  })
})
