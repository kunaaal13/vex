import { afterAll, beforeAll, expect, test } from "bun:test"

import { Miniflare, type Request as StandInRequest, Response as StandInResponse } from "miniflare"
import { z } from "zod"

/**
 * The assumption the whole ledger rests on: `@neondatabase/serverless` in HTTP mode, with
 * `neonConfig.fetchEndpoint` pointed at PlanetScale's `/sql`, bundled into a Worker and called from
 * inside a Durable Object. Nothing else in the tree exercises it — the bench's workerd leg is D1,
 * and the PlanetScale leg runs under Bun.
 *
 * The branch is stood in for over the same JSON protocol PlanetScale answers, so this gate runs on
 * every `bun test`: no database, no secret, and it fails rather than skips when the transport does
 * not open.
 */
const HOST = "standin.planetscale.test"
const REDIRECT = "https://redirect.planetscale.test/sql"
const BRANCH_URL = `postgresql://vex:standin-password@${HOST}:5432/vex-analytics`

interface Wire {
  url: string
  query: string
  params: string[]
}

const requests: Wire[] = []
let redirect = false

/** One query as it arrives over the wire: the statement and its bound values, which travel as text. */
const Query = z.object({
  query: z.string(),
  params: z.array(z.union([z.string(), z.number()])).transform((values) => values.map(String)),
})

const FIELDS = [
  { name: "day", dataTypeID: 25 },
  { name: "user_id", dataTypeID: 25 },
  { name: "turns", dataTypeID: 20 },
  { name: "input_tokens", dataTypeID: 20 },
  { name: "output_tokens", dataTypeID: 20 },
]
const ROW = ["2026-11-19", "workerd_probe", "1", "900", "120"]

/**
 * PlanetScale's side of the wire: the driver's one POST per query, answered with fields and rows for
 * a SELECT and a count for an insert.
 */
async function standIn(request: StandInRequest): Promise<StandInResponse> {
  const body = Query.parse(await request.json())

  requests.push({ url: request.url, query: body.query, params: body.params })

  if (redirect && request.url === `https://${HOST}/sql`) {
    return new StandInResponse(null, { status: 307, headers: { Location: REDIRECT } })
  }

  const payload = body.query.trimStart().startsWith("INSERT")
    ? { command: "INSERT", rowCount: 1, fields: [], rows: [] }
    : { command: "SELECT", rowCount: 1, fields: FIELDS, rows: [ROW] }

  return StandInResponse.json(payload)
}

let mf: Miniflare | undefined

beforeAll(async () => {
  const built = await Bun.build({
    entrypoints: [new URL("./workerd-probe.ts", import.meta.url).pathname],
    target: "browser",
    format: "esm",
  })

  if (!built.success) throw new Error(built.logs.map((log) => JSON.stringify(log)).join("\n"))

  mf = new Miniflare({
    workers: [
      {
        config: {
          name: "ledger-probe",
          // The deployed Worker's own settings (apps/api/wrangler.jsonc).
          compatibilityDate: "2026-11-04",
          compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": { type: "esm", contents: await built.outputs[0]!.text() },
            },
          },
          env: {
            ANALYTICS_DATABASE_URL: { type: "text", value: BRANCH_URL },
            PROBE: { type: "durable-object", exportName: "LedgerProbe", worker: "ledger-probe" },
          },
          exports: { LedgerProbe: { type: "durable-object", storage: "sqlite" } },
        },
        dev: { outboundService: { type: "fetcher", handler: standIn } },
      },
    ],
  })
})

afterAll(() => mf?.dispose())

test("the Durable Object sends closed API and CLI snapshots over HTTP", async () => {
  if (!mf) throw new Error("Miniflare did not start: the transport gate did not run")

  const namespace = await mf.getDurableObjectNamespace("PROBE")
  const probe = namespace.get(namespace.idFromName("one"))
  const response = await probe.fetch("https://probe.internal/")

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual([
    {
      day: "2026-11-19",
      user_id: "workerd_probe",
      turns: 1,
      input_tokens: 900,
      output_tokens: 120,
    },
  ])

  // One POST per query, to the branch host's `/sql`, which is the endpoint PlanetScale documents.
  expect(requests.map((request) => request.url)).toEqual([
    `https://${HOST}/sql`,
    `https://${HOST}/sql`,
    `https://${HOST}/sql`,
    `https://${HOST}/sql`,
  ])
  expect(requests[0]?.query).toContain("INSERT INTO turn_ledger")
  expect(requests[0]?.query).toContain(
    "ON CONFLICT (user_id, bot_id, turn_id, started_at) DO NOTHING",
  )
  // The HTTP protocol sends every bound value as text; the branch casts them to the column types.
  // The account leads, because it is part of the key the statement names.
  const at = Date.UTC(2026, 10, 19, 12)
  const first = ["workerd_probe", 1, 1, 1, at - 1000, at, 900, 120].map(String)
  const second = ["workerd_probe", 1, 2, 1, at - 500, at, 0, 0].map(String)

  expect(requests[0]?.params).toEqual(first)
  expect(requests[1]?.params).toEqual(first)
  expect(requests[2]?.params).toEqual(second)
  expect(requests[3]?.query).toContain("FROM turn_ledger")

  redirect = true
  const report = await probe.fetch("https://probe.internal/report")

  expect(report.status).toBe(200)
  expect(await report.json()).toMatchObject({
    available: false,
    reason: "The activity ledger could not be read.",
  })
  expect(requests.slice(4).map((request) => request.url)).toEqual([`https://${HOST}/sql`])
}, 60_000)
