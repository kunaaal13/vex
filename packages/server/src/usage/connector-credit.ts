import type { ToolCallOutcome } from "@vex/core/engines/engine"
import { TREG_DOMAIN_MAX_MICRO } from "@vex/core/tools/builtin-catalog"
import { sha256Text } from "@vex/core/utils/hash"
import { isPrivateHost } from "@vex/core/utils/private-host"
import { z } from "zod"

import { readBoundedText } from "../lib/bounded-body"
import { monthEnd, monthOf } from "./monthly-turns"

const MONTHLY_CREDIT_MICRO = 1_000_000
const MOZ_URL = "https://treg.to/call/moz.web.url.metrics"
const NO_RESULT = "Treg did not return domain metrics."

const Domain = z
  .hostname()
  .refine((value) => value.includes(".") && !isPrivateHost(value), "Use a public domain.")

/** One allowed single-target request from a bot turn to its account's UserHub. */
export const FundedDomainLookup = z.object({
  domain: Domain,
  botId: z.number().int().positive(),
  turnId: z.number().int().positive(),
  callId: z.string().min(1).max(500),
})

const Metrics = z.object({
  results: z.tuple([
    z.object({
      domain_authority: z.number().min(0).max(100),
      spam_score: z.number().min(0).max(100),
    }),
  ]),
})
const ProviderCallId = z.string().regex(/^[\w-]{1,128}$/)
const Charge = z
  .string()
  .regex(/^\d{1,10}$/)
  .transform(Number)
// Treg guarantees these refusals are uncharged for the matching HTTP status.
const UNCHARGED_STATUS = new Map([
  ["route_max_cost", 402],
  ["insufficient_balance", 402],
  ["funds_required", 403],
  ["own_key_required", 403],
  ["share_busy", 429],
  ["provider_rate_limited", 429],
  ["org_concurrency_limit", 429],
  ["org_rate_limit", 429],
  ["upstream_busy", 503],
])
const UnchargedRefusal = z.object({ error: z.string() })
const UnchargedResponse = z.union([
  UnchargedRefusal,
  z.object({ detail: UnchargedRefusal }).transform(({ detail }) => detail),
])

/** The remaining included credit after accounting for settled charges and outstanding holds. */
export function connectorCreditBalance(sql: SqlStorage, now = Date.now()) {
  const { committed, paused } = sql
    .exec<{ committed: number; paused: number }>(
      `SELECT COALESCE(SUM(microdollars), 0) AS committed,
              EXISTS (SELECT 1 FROM connector_credit_calls WHERE microdollars > reserved_microdollars) AS paused
       FROM connector_credit_calls WHERE month = ?1`,
      monthOf(now),
    )
    .one()

  return {
    limitMicrodollars: MONTHLY_CREDIT_MICRO,
    remainingMicrodollars: paused ? 0 : Math.max(0, MONTHLY_CREDIT_MICRO - committed),
    resetsAt: monthEnd(now),
    paused: paused === 1,
  }
}

/** Paid connector credit is admitted before the request. Uncertain charges keep their reservation. */
export async function fundedDomainMetrics(
  sql: SqlStorage,
  userId: string,
  token: string,
  lookup: z.infer<typeof FundedDomainLookup>,
): Promise<ToolCallOutcome> {
  const customer = await sha256Text(userId)
  const id = await sha256Text(
    JSON.stringify([customer, lookup.botId, lookup.turnId, lookup.callId]),
  )
  const month = monthOf(Date.now())
  const claimed = sql.exec(
    `INSERT OR IGNORE INTO connector_credit_calls (id, month, microdollars, reserved_microdollars)
     SELECT ?1, ?2, ?3, ?3
     WHERE (SELECT COALESCE(SUM(microdollars), 0) FROM connector_credit_calls WHERE month = ?2)
       + ?3 <= ?4
       AND NOT EXISTS (SELECT 1 FROM connector_credit_calls
         WHERE microdollars > reserved_microdollars)`,
    id,
    month,
    TREG_DOMAIN_MAX_MICRO,
    MONTHLY_CREDIT_MICRO,
  )

  if (claimed.rowsWritten === 0) {
    const duplicate = sql.exec("SELECT id FROM connector_credit_calls WHERE id = ?", id).toArray()

    return {
      ok: false,
      output: duplicate.length
        ? "Vex already sent this lookup."
        : "Included connector credit is unavailable for this lookup this month.",
    }
  }

  try {
    const response = await fetch(MOZ_URL, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": id,
        "X-Treg-Token": token,
        "X-Treg-Meta": `customer=${customer}`,
        "X-Treg-Route-Max-Cost": (TREG_DOMAIN_MAX_MICRO / 1_000_000).toFixed(6),
      },
      body: JSON.stringify({ targets: [lookup.domain] }),
    })

    if (response.redirected || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel()

      return { ok: false, output: NO_RESULT }
    }

    const callHeader = response.headers.get("X-Treg-Call-Id")
    const chargeHeader =
      response.headers.get("X-Treg-Original-Cost-Micro") ??
      response.headers.get("X-Treg-Cost-Micro")
    const providerId = ProviderCallId.safeParse(callHeader)

    if (
      !response.ok &&
      response.headers.get("X-Treg-Error") === "1" &&
      (callHeader === null || providerId.success) &&
      chargeHeader === null
    ) {
      const body = await readBoundedText(response, 8 * 1024)
      const refusal = UnchargedResponse.safeParse(JSON.parse(body))

      if (!refusal.success) return { ok: false, output: NO_RESULT }

      const { error } = refusal.data

      if (response.status !== UNCHARGED_STATUS.get(error)) {
        return { ok: false, output: NO_RESULT }
      }

      // Treg rejected the call before charging. Keep the ledger row for idempotency.
      sql.exec(
        "UPDATE connector_credit_calls SET provider_call_id = ?, microdollars = 0 WHERE id = ?",
        providerId.data ?? null,
        id,
      )

      return {
        ok: false,
        output:
          error === "route_max_cost"
            ? "The current price exceeds the limit for this Treg lookup."
            : "Included Treg lookups are temporarily unavailable.",
      }
    }

    const charge = Charge.safeParse(chargeHeader)

    if (providerId.success) {
      // Treg returns its final charge in a header. Keep the hold if the response is incomplete.
      const microdollars =
        response.status !== 202 && charge.success ? charge.data : TREG_DOMAIN_MAX_MICRO

      sql.exec(
        "UPDATE connector_credit_calls SET provider_call_id = ?, microdollars = ? WHERE id = ?",
        providerId.data,
        microdollars,
        id,
      )

      if (microdollars > TREG_DOMAIN_MAX_MICRO) {
        await response.body?.cancel()

        return { ok: false, output: NO_RESULT }
      }
    }

    if (response.status !== 200 || !providerId.success) {
      await response.body?.cancel()

      return { ok: false, output: NO_RESULT }
    }

    const body = await readBoundedText(response, 64 * 1024)
    const { results } = Metrics.parse(JSON.parse(body))

    return {
      ok: true,
      output: JSON.stringify({ domain: lookup.domain, ...results[0] }),
    }
  } catch {
    return { ok: false, output: NO_RESULT }
  }
}
