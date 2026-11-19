import { appendEvent } from "../chat/event-store"
import { createThread, endTurn, startTurn } from "../chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "../database/bot-agent"
import { applyMigrations } from "../lib/sqlite/migrations"
import { instanceActivity } from "./activity"
import { postgresLedger } from "./postgres"
import { type AnalyticsEnv, recordTurnFromLog } from "./store"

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

  async fetch(request: Request): Promise<Response> {
    const url = this.env.ANALYTICS_DATABASE_URL

    // Loud, not silent: a probe with no URL proves nothing about the transport, so it fails.
    if (!url) throw new Error("workerd probe has no ANALYTICS_DATABASE_URL to open")

    const at = Date.UTC(2026, 10, 19, 12)
    const storage = this.state.storage

    if (new URL(request.url).pathname === "/report") {
      return Response.json(await instanceActivity(this.env, { days: 1, now: at }))
    }

    applyMigrations(storage, BOT_AGENT_MIGRATIONS)

    const threadId = createThread(storage, at - 1_000, "ledger probe")
    const turnId = startTurn(storage, threadId, at - 1_000)
    const apiTurn = { userId: "workerd_probe", botId: 1, threadId, turnId }

    for (const [inputTokens, outputTokens] of [
      [800, 100],
      [100, 20],
    ] as const) {
      appendEvent(storage, {
        threadId,
        turnId,
        at: at - 500,
        event: { type: "usage", inputTokens, outputTokens },
      })
    }

    // An open turn must make no request, even if it has reported tokens.
    await recordTurnFromLog(this.env, storage, apiTurn)
    endTurn(storage, turnId, "done", at)
    await recordTurnFromLog(this.env, storage, apiTurn)
    await recordTurnFromLog(this.env, storage, apiTurn)

    const cliTurn = startTurn(storage, threadId, at - 500)

    endTurn(storage, cliTurn, "done", at)
    await recordTurnFromLog(this.env, storage, {
      ...apiTurn,
      turnId: cliTurn,
    })

    const store = postgresLedger(url)
    const rows = await store.activity({ since: at - 86_400_000, until: at + 86_400_000 })

    return Response.json(rows)
  }
}

export default { fetch: () => new Response("ok") }
