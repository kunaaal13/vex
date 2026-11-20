const DAY_MS = 86_400_000

/** Multipliers of a power of ten that read as clean axis tops. */
const NICE_STEPS = [1, 2, 2.5, 5, 10]

/** One day of the activity report, as the API sends it. */
export interface ReportDay {
  /** `YYYY-MM-DD`, UTC. */
  day: string
  turns: number
  inputTokens: number
  outputTokens: number
}

/** One column of the People page's activity chart. */
export interface ChartDay {
  /** `YYYY-MM-DD`, UTC. */
  day: string
  turns: number
  tokens: number
}

/**
 * Every UTC day the report's window touches, oldest first, so a day with no turns still has its
 * place on the axis. The report only lists days that had turns.
 */
export function chartDays(report: { since: number; until: number; days: ReportDay[] }): ChartDay[] {
  const byDay = new Map(report.days.map((day) => [day.day, day]))
  const columns: ChartDay[] = []

  for (let at = Math.floor(report.since / DAY_MS) * DAY_MS; at < report.until; at += DAY_MS) {
    const day = new Date(at).toISOString().slice(0, 10)
    const found = byDay.get(day)

    columns.push({
      day,
      turns: found?.turns ?? 0,
      tokens: found ? found.inputTokens + found.outputTokens : 0,
    })
  }

  return columns
}

/** The value at the top of the chart's axis: the tallest column rounded up to a clean number. */
export function axisTop(max: number): number {
  if (max <= 5) return Math.max(Math.ceil(max), 1)

  const scale = 10 ** Math.floor(Math.log10(max))
  const step = NICE_STEPS.find((candidate) => candidate * scale >= max) ?? 10

  return step * scale
}

/** Turns and tokens over the whole window, for the chart's headline. */
export function activityTotals(days: ChartDay[]): { turns: number; tokens: number } {
  return days.reduce(
    (totals, day) => {
      totals.turns += day.turns
      totals.tokens += day.tokens

      return totals
    },
    { turns: 0, tokens: 0 },
  )
}
