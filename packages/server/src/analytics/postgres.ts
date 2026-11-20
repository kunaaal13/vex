import { neon, neonConfig } from "@neondatabase/serverless"

import {
  ACTIVITY_SQL,
  SAVE_TURN_SQL,
  ActivityRow,
  activityParams,
  saveTurnParams,
  type TurnUsage,
} from "./ledger"
import type { AnalyticsStore } from "./store"

/**
 * PlanetScale Postgres over HTTP: the same transport PlanetScale documents for Workers without
 * Hyperdrive. A query is one POST to the branch's `/sql` endpoint, so the Worker keeps no
 * connection and needs no pooling.
 */
export function postgresLedger(url: string): AnalyticsStore {
  // PlanetScale serves Postgres queries from `/sql` on the branch host, not Neon's default path.
  neonConfig.fetchEndpoint = (host) => `https://${host}/sql`

  // The driver sends the credentials in a custom header. Stop redirects at the branch origin.
  const sql = neon(url, { fetchOptions: { redirect: "manual" } })

  return {
    async saveTurn(turn: TurnUsage) {
      await sql.query(SAVE_TURN_SQL, saveTurnParams(turn))
    },
    async activity({ since, until }) {
      const rows = await sql.query(ACTIVITY_SQL, activityParams({ since, until }))

      return ActivityRow.array().parse(rows)
    },
  }
}
