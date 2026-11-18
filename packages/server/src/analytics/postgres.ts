import { neon, neonConfig } from "@neondatabase/serverless"

import {
  ACTIVITY_SQL,
  APPEND_TURN_SQL,
  ActivityRow,
  appendTurnParams,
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

  const sql = neon(url)

  return {
    async appendTurn(turn: TurnUsage) {
      await sql.query(APPEND_TURN_SQL, appendTurnParams(turn))
    },
    async activity({ since, until }) {
      const rows = await sql.query(ACTIVITY_SQL, [since, until])

      return ActivityRow.array().parse(rows)
    },
  }
}
