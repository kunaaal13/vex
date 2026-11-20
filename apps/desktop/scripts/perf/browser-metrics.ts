import { z } from "zod"

import type { ChromePage } from "./chrome"

const coldOpen = z.object({
  firstContentfulPaintMs: z.number().nullable(),
  transferredBytes: z.number(),
  decodedBytes: z.number(),
  scriptRequests: z.number(),
})

/** Reads cold-open paint and resource costs from the current navigation. */
export function coldOpenMetrics(page: ChromePage) {
  return page.evaluate(
    `(() => {
      const navigation = performance.getEntriesByType("navigation")[0]
      const paint = performance.getEntriesByName("first-contentful-paint")[0]
      let transferredBytes = navigation?.transferSize ?? 0
      let decodedBytes = navigation?.decodedBodySize ?? 0
      let scriptRequests = 0

      for (const entry of performance.getEntriesByType("resource")) {
        transferredBytes += entry.transferSize
        decodedBytes += entry.decodedBodySize
        if (new URL(entry.name).pathname.endsWith(".js")) scriptRequests++
      }

      return {
        firstContentfulPaintMs: paint ? Math.round(paint.startTime) : null,
        transferredBytes,
        decodedBytes,
        scriptRequests,
      }
    })()`,
    coldOpen,
  )
}

const counters = z.object({ metrics: z.array(z.object({ name: z.string(), value: z.number() })) })
const millis = (seconds: number) => Math.round(seconds * 100_000) / 100

async function readWork(page: ChromePage) {
  const { metrics } = counters.parse(await page.send("Performance.getMetrics"))
  const values = new Map(metrics.map(({ name, value }) => [name, value]))

  return {
    script: z.number().parse(values.get("ScriptDuration")),
    task: z.number().parse(values.get("TaskDuration")),
    layout: z.number().parse(values.get("LayoutDuration")),
    style: z.number().parse(values.get("RecalcStyleDuration")),
  }
}

/** Reports the browser's main-thread work during one action or idle window. */
export async function measureMainThread(page: ChromePage, exercise: () => Promise<void>) {
  await page.send("Performance.enable")

  try {
    const before = await readWork(page)
    const started = performance.now()

    await exercise()

    const after = await readWork(page)

    return {
      elapsedMs: Math.round(performance.now() - started),
      scriptMs: millis(after.script - before.script),
      taskMs: millis(after.task - before.task),
      layoutMs: millis(after.layout - before.layout),
      styleMs: millis(after.style - before.style),
    }
  } finally {
    await page.send("Performance.disable")
  }
}

/** Gets a percentile from elapsed times, rounded to a tenth of a millisecond. */
export function percentile(samples: number[], fraction: number) {
  const value = samples.toSorted((a, b) => a - b)[Math.ceil(samples.length * fraction) - 1] ?? 0

  return Math.round(value * 10) / 10
}

/** Samples frame gaps while the action runs, stopping the sampler on completion or error. */
export async function measureFrames(page: ChromePage, exercise: () => Promise<void>) {
  await page.evaluate(
    `(() => {
      const gaps = []
      let last = null
      let frame

      function sample(now) {
        if (last !== null) gaps.push(now - last)
        last = now
        frame = requestAnimationFrame(sample)
      }

      frame = requestAnimationFrame(sample)
      window.__perfStopFrames = () => {
        cancelAnimationFrame(frame)
        return gaps
      }
      return true
    })()`,
    z.boolean(),
  )

  let samples: number[]

  try {
    await exercise()
  } finally {
    samples = await page.evaluate("window.__perfStopFrames()", z.array(z.number()))
  }

  return {
    sampledFrames: samples.length,
    frameGapP95Ms: percentile(samples, 0.95),
    slowFrames: samples.filter((sample) => sample > 32).length,
  }
}
