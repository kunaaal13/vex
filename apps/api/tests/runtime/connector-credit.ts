import assert from "node:assert/strict"

import { monthEnd, monthOf } from "@vex/server/usage/monthly-turns"
import { Response } from "miniflare"
import { z } from "zod"

import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

const USER = "fixture_connector_buyer"
const TOKEN = "fixture-treg-token"

/** Exercises the paid check, spend admission and failure handling through the real UserHub. */
export async function checkConnectorCredit(directory: string) {
  const requests: string[] = []
  const { mf, worker, db, outbound } = await startWorker(directory, {
    plan: "plan_connector_fixture",
    reply: "Fixture reply.",
    fundedTregToken: TOKEN,
    async respond(request) {
      if (request.url !== "https://treg.to/call/moz.web.url.metrics") return null

      const id = request.headers.get("Idempotency-Key") ?? ""

      requests.push(id)
      assert.equal(request.method, "POST")
      assert.equal(request.headers.get("X-Treg-Token"), TOKEN)
      assert.equal(request.headers.get("X-Treg-Route-Max-Cost"), "0.010000")
      assert.match(request.headers.get("X-Treg-Meta") ?? "", /^customer=[0-9a-f]{64}$/)
      assert.match(id, /^[0-9a-f]{64}$/)
      const payload = await request.json()

      if (requests.length === 1) {
        assert.deepEqual(payload, { targets: ["cap.example.com"] })

        return Response.json(
          { error: "route_max_cost", estimated_cost_micro: 10001, max_cost_micro: 10000 },
          { status: 402, headers: { "X-Treg-Error": "1" } },
        )
      }

      if (requests.length === 2) {
        assert.deepEqual(payload, { targets: ["balance.example.com"] })

        return Response.json(
          { detail: { error: "insufficient_balance", topup_url: "https://example.test/private" } },
          { status: 402, headers: { "X-Treg-Error": "1" } },
        )
      }

      if (requests.length === 3) {
        assert.deepEqual(payload, { targets: ["unfunded.example.com"] })

        return Response.json(
          { detail: { error: "funds_required", topup_url: "https://example.test/private" } },
          { status: 403, headers: { "X-Treg-Error": "1" } },
        )
      }

      if (requests.length === 4) {
        assert.deepEqual(payload, { targets: ["own-key.example.com"] })

        return Response.json(
          { error: "own_key_required" },
          { status: 403, headers: { "X-Treg-Error": "1" } },
        )
      }

      if (requests.length === 5) {
        assert.deepEqual(payload, { targets: ["busy.example.com"] })

        return Response.json(
          { detail: { error: "share_busy", retry_after_s: 3 } },
          { status: 429, headers: { "X-Treg-Error": "1", "X-Treg-Call-Id": "fixture_busy" } },
        )
      }

      if (requests.length === 6) {
        assert.deepEqual(payload, { targets: ["upstream-busy.example.com"] })

        return Response.json(
          { error: "upstream_busy", retry_after_s: 3 },
          {
            status: 503,
            headers: { "X-Treg-Error": "1", "X-Treg-Call-Id": "fixture_upstream_busy" },
          },
        )
      }

      if (requests.length === 7) {
        assert.deepEqual(payload, { targets: ["unknown.example.com"] })

        return Response.json(
          { error: "share_busy", detail: "fixture: private provider balance" },
          { status: 502, headers: { "X-Treg-Error": "1" } },
        )
      }

      assert.deepEqual(payload, { targets: ["example.com"] })

      if (requests.length === 9) {
        return Response.json(
          { error: "route_max_cost" },
          {
            status: 402,
            headers: {
              "X-Treg-Error": "1",
              "X-Treg-Cost-Micro": "10001",
              "X-Treg-Call-Id": "fixture_overcharge",
            },
          },
        )
      }

      return Response.json(
        { results: [{ domain_authority: 40, spam_score: 1, internal: "private provider field" }] },
        {
          headers: {
            "X-Treg-Cost-Micro": "6667",
            "X-Treg-Call-Id": `fixture_call_${requests.length}`,
          },
        },
      )
    },
  })

  try {
    await seedOwnerSession(db, { userId: USER, email: FIXTURE.email, token: FIXTURE.token })
    const creditUrl = `${FIXTURE.origin}/api/v1/plugins/credit`
    const creditSchema = z
      .object({
        limitMicrodollars: z.number().int(),
        remainingMicrodollars: z.number().int(),
        resetsAt: z.number().int(),
        paused: z.boolean(),
      })
      .strict()
      .nullable()

    async function readCredit(token: string = FIXTURE.token) {
      const response = await worker.fetch(creditUrl, {
        headers: { Authorization: `Bearer ${token}` },
      })

      assert.equal(response.status, 200)
      assert.match(response.headers.get("Cache-Control") ?? "", /no-store/)

      return creditSchema.parse(await response.json())
    }

    assert.equal((await worker.fetch(creditUrl)).status, 401)
    assert.equal(await readCredit(), null)

    const roster = await worker.fetch(`${FIXTURE.origin}/api/v1/bots`, {
      headers: { Authorization: `Bearer ${FIXTURE.token}` },
    })
    const vector = z
      .array(z.object({ id: z.number(), kind: z.string() }))
      .parse(await roster.json())
      .find((bot) => bot.kind === "vector")

    assert.ok(vector)
    const botId = vector.id
    const probe = await mf.getWorker("connector-credit-fixture")

    async function lookup(callId: string, domain = "example.com") {
      const response = await probe.fetch(`${FIXTURE.origin}/${USER}`, {
        method: "POST",
        body: JSON.stringify({ callId, domain, botId, turnId: 1 }),
      })

      return z.object({ ok: z.boolean(), output: z.string() }).parse(await response.json())
    }

    const noPlan = await lookup("no-plan")

    assert.equal(noPlan.ok, false)
    assert.match(noPlan.output, /active Vex plan/)
    assert.equal(requests.length, 0)

    await db
      .prepare(
        "INSERT INTO whop_buyers (email, member_id, user_id, paid_until, checked_at) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(FIXTURE.email, "member_connector_fixture", USER, Date.now() + 86_400_000, Date.now())
      .run()

    const otherToken = "fixture-unpaid-connector-session"

    await seedOwnerSession(db, {
      userId: "fixture_other_connector_user",
      email: "other-connector@example.test",
      token: otherToken,
    })
    assert.equal(await readCredit(otherToken), null)
    assert.deepEqual(await readCredit(), {
      limitMicrodollars: 1_000_000,
      remainingMicrodollars: 1_000_000,
      resetsAt: monthEnd(Date.now()),
      paused: false,
    })

    const aboveCeiling = await lookup("above-ceiling", "cap.example.com")

    assert.equal(aboveCeiling.ok, false)
    assert.equal((await readCredit())?.remainingMicrodollars, 1_000_000)
    assert.match((await lookup("above-ceiling", "cap.example.com")).output, /already sent/)
    assert.equal(requests.length, 1)

    const noBalance = await lookup("team-balance", "balance.example.com")

    assert.equal(noBalance.ok, false)
    assert.doesNotMatch(noBalance.output, /balance|topup|example\.test/i)
    assert.equal((await readCredit())?.remainingMicrodollars, 1_000_000)

    for (const domain of ["unfunded.example.com", "own-key.example.com"]) {
      const result = await lookup(domain, domain)

      assert.equal((await readCredit())?.remainingMicrodollars, 1_000_000)
      assert.deepEqual(result, {
        ok: false,
        output: "Included Treg lookups are temporarily unavailable.",
      })
    }

    for (const domain of ["busy.example.com", "upstream-busy.example.com"]) {
      const result = await lookup(domain, domain)

      assert.equal(result.ok, false)
      assert.equal((await readCredit())?.remainingMicrodollars, 1_000_000)
      assert.match((await lookup(domain, domain)).output, /already sent/)
    }

    const store = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", { name: USER })
    const refusals = await store.exec(
      `SELECT provider_call_id, microdollars FROM connector_credit_calls
       WHERE provider_call_id IN ('fixture_busy', 'fixture_upstream_busy') ORDER BY provider_call_id`,
    )

    assert.deepEqual(refusals, [
      { provider_call_id: "fixture_busy", microdollars: 0 },
      { provider_call_id: "fixture_upstream_busy", microdollars: 0 },
    ])
    await store.exec(
      "INSERT INTO connector_credit_calls (id, month, microdollars, reserved_microdollars) VALUES ('earlier', ?, 980000, 980000)",
      monthOf(Date.now()),
    )

    const unknown = await lookup("unknown", "unknown.example.com")

    assert.equal(unknown.ok, false)
    assert.equal(unknown.output, "Treg did not return domain metrics.")
    assert.match((await lookup("unknown")).output, /already sent/)
    assert.equal(requests.length, 7, `Unexpected outbound origins: ${outbound.join(", ")}`)
    assert.equal((await readCredit())?.remainingMicrodollars, 10_000)

    const results = await Promise.all([lookup("first"), lookup("second")])
    const passed = results.find((result) => result.ok)

    assert.deepEqual(JSON.parse(passed?.output ?? "null"), {
      domain: "example.com",
      domain_authority: 40,
      spam_score: 1,
    })
    assert.equal(results.filter((result) => !result.ok).length, 1)
    assert.match(
      results.find((result) => !result.ok)?.output ?? "",
      /included connector credit is unavailable/i,
    )
    assert.equal(requests.length, 8)

    const [credit] = await store.exec(
      "SELECT SUM(microdollars) AS used FROM connector_credit_calls",
    )

    assert.equal(credit?.used, 996_667)
    assert.equal((await readCredit())?.remainingMicrodollars, 3_333)

    // Rehearse an overcharge with room left in the account so the provider mismatch, not the cap, stops it.
    await store.exec("UPDATE connector_credit_calls SET microdollars = 10 WHERE id = 'earlier'")
    assert.equal((await lookup("overcharge")).ok, false)
    assert.match(
      (await lookup("after-overcharge")).output,
      /included connector credit is unavailable/i,
    )
    assert.equal(requests.length, 9)
    assert.deepEqual(await readCredit(), {
      limitMicrodollars: 1_000_000,
      remainingMicrodollars: 0,
      resetsAt: monthEnd(Date.now()),
      paused: true,
    })
    assert.deepEqual(outbound, [])
    console.log(
      "PASS connector credit releases unpaid refusals and reports holds, spend and pauses",
    )
  } finally {
    await mf.dispose()
  }
}
