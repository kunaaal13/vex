import { postgresLedger } from "./postgres"
import type { AnalyticsEnv } from "./store"

/**
 * The worker side of `workerd.test.ts`: a Durable Object that records one turn and reads the
 * report through the real `/sql` transport, so the gate runs the driver where production calls it
 * from. `global_fetch_strictly_public` and `nodejs_compat` are the deployed Worker's flags.
 */
export class LedgerProbe {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: AnalyticsEnv,
  ) {}

  async fetch(): Promise<Response> {
    const url = this.env.ANALYTICS_DATABASE_URL

    // Loud, not silent: a probe with no URL proves nothing about the transport, so it fails.
    if (!url) throw new Error("workerd probe has no ANALYTICS_DATABASE_URL to open")

    const at = Date.UTC(2026, 10, 19, 12)
    const store = postgresLedger(url)

    await this.state.blockConcurrencyWhile(async () => {
      await store.appendTurn({
        userId: "workerd_probe",
        botId: 1,
        threadId: 1,
        turnId: 1,
        at,
        inputTokens: 900,
        outputTokens: 120,
      })

      // A second account's first turn, with the same bot and turn ids: the key has to tell them
      // apart, or one person's tokens land on the other's row.
      await store.appendTurn({
        userId: "workerd_probe_two",
        botId: 1,
        threadId: 1,
        turnId: 1,
        at,
        inputTokens: 5,
        outputTokens: 6,
      })
    })

    const rows = await store.activity({ since: at - 86_400_000, until: at + 86_400_000 })

    return Response.json(rows)
  }
}

export default { fetch: () => new Response("ok") }
