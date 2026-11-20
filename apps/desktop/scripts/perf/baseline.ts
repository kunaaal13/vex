import { isNumber } from "@vex/core/shared/guards"
import { z } from "zod"

import type { ScenarioData } from "./harness"

/** One scenario's measurements from one benchmark run. */
export interface ScenarioReport {
  scenario: string
  data: ScenarioData
}

/** A metric's spread over the measured runs; `deviation` is the median absolute deviation. */
export interface MetricSummary {
  median: number
  p95: number
  min: number
  max: number
  deviation: number
}

/** How noisy a metric is, read from its name: `…Ms` is time, `…HeapBytes` heap, `…Bytes` size. */
type MetricKind = "time" | "heap" | "bytes" | "count"

/** The smallest relative and absolute allowance a metric of one kind gets. */
interface KindPolicy {
  tolerance: number
  slack: number
}

const POLICY = {
  time: { tolerance: 0.25, slack: 25 },
  heap: { tolerance: 0.1, slack: 512 * 1024 },
  bytes: { tolerance: 0.02, slack: 4096 },
  count: { tolerance: 0.1, slack: 2 },
} satisfies Record<MetricKind, KindPolicy>

/**
 * A metric's tolerance is this many times its median absolute deviation over its median. The
 * deviation ignores one outlier run, as the checked median does, and four of them (about 2.7
 * standard deviations) leave room for a slower run than any seen.
 */
const SPREAD_FACTOR = 4

/**
 * Metrics left out of the check: ones the scenario fixes, ones where more is better (painted
 * frames), and frame-paced ones, which headless Chrome halves to 30 fps when the host throttles
 * (on battery, for one) regardless of the page.
 */
const UNCHECKED = new Set([
  "elapsedMs",
  "sampledFrames",
  "inputCount",
  "accessibleRows",
  "whileFinding",
  "deltas",
  "slowFrames",
  "frameGapP95Ms",
  "deltaToPaintP50Ms",
  "deltaToPaintP95Ms",
  "scriptedInputToFrameP50Ms",
  "scriptedInputToFrameP95Ms",
])

/** A checked metric in the baseline file: its median and the room it has to grow. */
export const BaselineMetric = z.object({
  median: z.number(),
  tolerance: z.number(),
  slack: z.number(),
})

/** The checked-in baseline: the machine it was measured on and each metric's budget. */
export const Baseline = z.object({
  machine: z.string(),
  runs: z.number(),
  metrics: z.record(z.string(), BaselineMetric),
})

/** A parsed baseline file. */
export type Baseline = z.infer<typeof Baseline>

function kindOf(metric: string): MetricKind {
  if (metric.endsWith("HeapBytes")) return "heap"

  if (metric.endsWith("Bytes")) return "bytes"

  if (metric.endsWith("Ms")) return "time"

  return "count"
}

function nearest(sorted: number[], fraction: number) {
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? 0
}

function middleOf(sorted: number[]) {
  const middle = Math.floor(sorted.length / 2)
  const upper = sorted[middle] ?? 0

  if (sorted.length % 2 === 1) return upper

  return ((sorted[middle - 1] ?? upper) + upper) / 2
}

const round = (value: number) => Math.round(value * 100) / 100

/** Gathers every checked numeric metric across runs as `scenario.metric` → its spread. */
export function summarizeRuns(runs: ScenarioReport[][]): Map<string, MetricSummary> {
  const samples = new Map<string, number[]>()

  for (const run of runs) {
    for (const { scenario, data } of run) {
      for (const [metric, value] of Object.entries(data)) {
        if (!isNumber(value) || UNCHECKED.has(metric)) continue

        const key = `${scenario}.${metric}`
        const values = samples.get(key) ?? []

        values.push(value)
        samples.set(key, values)
      }
    }
  }

  const summaries = new Map<string, MetricSummary>()

  for (const [key, values] of samples) {
    const sorted = values.toSorted((a, b) => a - b)
    const middle = middleOf(sorted)
    const deviations = sorted.map((value) => Math.abs(value - middle)).toSorted((a, b) => a - b)

    summaries.set(key, {
      median: round(middle),
      p95: round(nearest(sorted, 0.95)),
      min: round(sorted[0] ?? 0),
      max: round(sorted.at(-1) ?? 0),
      deviation: round(middleOf(deviations)),
    })
  }

  return summaries
}

/** The highest median a metric may reach before the check fails. */
export function limitOf({ median, tolerance, slack }: z.infer<typeof BaselineMetric>) {
  return round(Math.max(median * (1 + tolerance), median + slack))
}

/**
 * A baseline from measured runs. Each tolerance is the kind's floor or `SPREAD_FACTOR` times the
 * median absolute deviation over the median, rounded up to 5%, whichever is larger.
 */
export function baselineFrom(
  summaries: Map<string, MetricSummary>,
  machine: string,
  runs: number,
): Baseline {
  const metrics: Baseline["metrics"] = {}

  for (const [key, summary] of [...summaries].toSorted(([a], [b]) => a.localeCompare(b))) {
    const policy = POLICY[kindOf(key)]
    const spread = summary.median > 0 ? summary.deviation / summary.median : 0
    const measured = Math.ceil(spread * SPREAD_FACTOR * 20) / 20

    metrics[key] = {
      median: summary.median,
      tolerance: Math.max(policy.tolerance, measured),
      slack: policy.slack,
    }
  }

  return { machine, runs, metrics }
}

/** Whether a metric held its budget, grew past it, vanished, or is new since the baseline. */
export type CheckStatus = "ok" | "regressed" | "missing" | "new"

/** One metric's line in the check table. */
export interface CheckRow {
  metric: string
  status: CheckStatus
  baseline: number | null
  limit: number | null
  median: number | null
  p95: number | null
}

/** Compares measured medians with the baseline's limits, one row per metric in either. */
export function checkAgainst(baseline: Baseline, summaries: Map<string, MetricSummary>) {
  const rows: CheckRow[] = []

  for (const [metric, budget] of Object.entries(baseline.metrics)) {
    const measured = summaries.get(metric)
    const limit = limitOf(budget)

    if (!measured) {
      rows.push({
        metric,
        status: "missing",
        baseline: budget.median,
        limit,
        median: null,
        p95: null,
      })

      continue
    }

    rows.push({
      metric,
      status: measured.median > limit ? "regressed" : "ok",
      baseline: budget.median,
      limit,
      median: measured.median,
      p95: measured.p95,
    })
  }

  for (const [metric, measured] of summaries) {
    if (metric in baseline.metrics) continue

    rows.push({
      metric,
      status: "new",
      baseline: null,
      limit: null,
      median: measured.median,
      p95: measured.p95,
    })
  }

  return {
    rows,
    failed: rows.some(({ status }) => status === "regressed" || status === "missing"),
  }
}

const cell = (value: number | null) => (value === null ? "-" : String(value))

/** A fixed-width text table, padded column by column. */
export function formatTable(header: string[], body: string[][]) {
  const widths = header.map((title, column) =>
    Math.max(title.length, ...body.map((row) => (row[column] ?? "").length)),
  )
  const line = (row: string[]) =>
    row
      .map((value, column) => value.padEnd(widths[column] ?? 0))
      .join("  ")
      .trimEnd()

  return [line(header), line(widths.map((width) => "-".repeat(width))), ...body.map(line)].join(
    "\n",
  )
}

/** The check's rows as a table, failing rows first. */
export function formatCheck(rows: CheckRow[]) {
  const order = { regressed: 0, missing: 1, new: 2, ok: 3 } satisfies Record<CheckStatus, number>
  const sorted = rows.toSorted(
    (a, b) => order[a.status] - order[b.status] || a.metric.localeCompare(b.metric),
  )

  return formatTable(
    ["status", "metric", "baseline", "limit", "median", "p95"],
    sorted.map((row) => [
      row.status.toUpperCase(),
      row.metric,
      cell(row.baseline),
      cell(row.limit),
      cell(row.median),
      cell(row.p95),
    ]),
  )
}

/** Measured spreads as a table, for a run with more than one sample. */
export function formatSummary(summaries: Map<string, MetricSummary>) {
  return formatTable(
    ["metric", "median", "p95", "min", "max", "deviation"],
    [...summaries].map(([metric, { median, p95, min, max, deviation }]) => [
      metric,
      String(median),
      String(p95),
      String(min),
      String(max),
      String(deviation),
    ]),
  )
}
