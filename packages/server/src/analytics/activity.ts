import {
  type AnalyticsEnv,
  type AnalyticsStore,
  analyticsStore,
  ledgerWriteFailures,
} from "./store"

/** One UTC day of activity across the instance. */
export interface ActivityDay {
  /** `YYYY-MM-DD`. */
  day: string
  turns: number
  inputTokens: number
  outputTokens: number
}

/** One person's activity in the window. */
export interface ActivityPerson {
  userId: string
  turns: number
  inputTokens: number
  outputTokens: number
}

/**
 * What the owner's activity report has: the days and people with turns in the window, or the
 * reason there are none. An unconfigured or unreachable ledger is an answer, not an error.
 */
export interface InstanceActivity {
  /** Whether this instance has a ledger at all; false means turns are not being recorded. */
  configured: boolean
  available: boolean
  /** Why the report is not whole, when it is not; null when it is. */
  reason: string | null
  /** The window's first instant, inclusive, epoch ms. */
  since: number
  /** The window's last instant, exclusive, epoch ms. */
  until: number
  /**
   * Ledger writes the isolate answering this report has seen refused since it started. Turns are
   * recorded in each bot's own Durable Object, so this counts only the refusals that isolate saw:
   * non-zero always means turns are missing, and zero proves nothing — an empty report with `dropped`
   * at 0 is what a ledger broken in every writing isolate looks like too.
   */
  dropped: number
  days: ActivityDay[]
  people: ActivityPerson[]
}

/** The longest window the report answers in one query: a year of days. */
export const ACTIVITY_MAX_DAYS = 365

/**
 * Turns and tokens over the last `days` days, from the turn ledger. One query answers the whole
 * report: whole days come from the daily rollup and only the window's partial first and last days
 * are scanned, so the rows read stay near days × people however many turns the window holds.
 */
export async function instanceActivity(
  env: AnalyticsEnv,
  options: { days: number; now: number; store?: AnalyticsStore | null },
): Promise<InstanceActivity> {
  const days = Math.min(Math.max(Math.round(options.days), 1), ACTIVITY_MAX_DAYS)
  const until = options.now
  const since = until - days * 86_400_000
  const dropped = ledgerWriteFailures()
  const unavailable = (reason: string, configured = true): InstanceActivity => ({
    configured,
    available: false,
    reason,
    since,
    until,
    dropped,
    days: [],
    people: [],
  })

  let rows: Awaited<ReturnType<AnalyticsStore["activity"]>>

  try {
    const store = options.store === undefined ? analyticsStore(env) : options.store

    if (!store)
      return unavailable(
        "This instance has no activity ledger configured (ANALYTICS_DATABASE_URL).",
        false,
      )

    rows = await store.activity({ since, until })
  } catch {
    // The driver may include the full connection string in an error.
    console.error("Activity ledger read failed")

    return unavailable("The activity ledger could not be read.")
  }

  const byDay = new Map<string, ActivityDay>()
  const byPerson = new Map<string, ActivityPerson>()

  for (const row of rows) {
    const day = byDay.get(row.day)

    if (day) {
      day.turns += row.turns
      day.inputTokens += row.input_tokens
      day.outputTokens += row.output_tokens
    } else {
      byDay.set(row.day, {
        day: row.day,
        turns: row.turns,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
      })
    }

    const person = byPerson.get(row.user_id)

    if (person) {
      person.turns += row.turns
      person.inputTokens += row.input_tokens
      person.outputTokens += row.output_tokens
    } else {
      byPerson.set(row.user_id, {
        userId: row.user_id,
        turns: row.turns,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
      })
    }
  }

  return {
    configured: true,
    available: true,
    reason:
      dropped > 0
        ? `${dropped} ledger writes have failed in the isolate answering this report since it started, so turns may be missing.`
        : null,
    since,
    until,
    dropped,
    days: [...byDay.values()].toSorted((a, b) => a.day.localeCompare(b.day)),
    people: [...byPerson.values()].toSorted((a, b) => b.turns - a.turns),
  }
}
