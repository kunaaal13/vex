import { expect, test } from "bun:test"

import { missingWhopSettings, whopEntitlement, whopPaidUntil, type WhopSend } from "./whop"

const ENV = { WHOP_API_KEY: "apik_test", WHOP_PLAN_ID: "plan_test" }

const members = (data: { email: string | null }[], hasNextPage = false) =>
  new Response(JSON.stringify({ data, page_info: { has_next_page: hasNextPage } }), { status: 200 })

test("a member on the plan under that exact address is a purchase", async () => {
  const asked: URL[] = []
  const entitlement = whopEntitlement(ENV, async (url) => {
    asked.push(url)

    return members([{ email: "Buyer@Example.com" }])
  })

  expect(await entitlement.purchaseFor(" buyer@example.com ")).toBe("paid")

  const url = asked[0] ?? new URL("about:blank")

  expect(url.searchParams.get("query")).toBe("buyer@example.com")
  expect(url.searchParams.get("membership_status")).toBe("active")
  expect(url.searchParams.get("variant_ids")).toBe("plan_test")
})

test("a name match without that address is not a purchase", async () => {
  const entitlement = whopEntitlement(ENV, async () => members([{ email: "someone@else.test" }]))

  expect(await entitlement.purchaseFor("buyer@example.com")).toBe("unpaid")
})

test("a member with no readable address leaves the purchase unknown", async () => {
  const entitlement = whopEntitlement(ENV, async () => members([{ email: null }]))

  expect(await entitlement.purchaseFor("buyer@example.com")).toBe("unknown")
})

test("an unreadable member beside a readable stranger is still unknown", async () => {
  const entitlement = whopEntitlement(ENV, async () =>
    members([{ email: "someone@else.test" }, { email: null }]),
  )

  expect(await entitlement.purchaseFor("buyer@example.com")).toBe("unknown")
})

test("the address still matches beside a member the key cannot read", async () => {
  const entitlement = whopEntitlement(ENV, async () =>
    members([{ email: null }, { email: "Buyer@Example.com" }]),
  )

  expect(await entitlement.purchaseFor("buyer@example.com")).toBe("paid")
})

test("a page that ends before the address could be on it is unknown", async () => {
  const entitlement = whopEntitlement(ENV, async () =>
    members([{ email: "someone@else.test" }], true),
  )

  expect(await entitlement.purchaseFor("buyer@example.com")).toBe("unknown")
})

test("a Whop refusal or outage is unknown, never a purchase", async () => {
  const refused = whopEntitlement(ENV, async () => new Response("{}", { status: 500 }))
  const offline = whopEntitlement(ENV, async () => {
    throw new Error("network down")
  })
  const malformed = whopEntitlement(ENV, async () => new Response("not json", { status: 200 }))

  expect(await refused.purchaseFor("buyer@example.com")).toBe("unknown")
  expect(await offline.purchaseFor("buyer@example.com")).toBe("unknown")
  expect(await malformed.purchaseFor("buyer@example.com")).toBe("unknown")
})

test("missing settings are named and reach no network", async () => {
  let asked = 0
  const entitlement = whopEntitlement({}, async () => {
    asked += 1

    return members([])
  })

  expect(missingWhopSettings({})).toEqual(["WHOP_API_KEY", "WHOP_PLAN_ID"])
  expect(missingWhopSettings({ WHOP_API_KEY: "apik_test" })).toEqual(["WHOP_PLAN_ID"])
  expect(missingWhopSettings(ENV)).toEqual([])
  expect(await entitlement.purchaseFor("buyer@example.com")).toBe("unknown")
  expect(asked).toBe(0)
})

const DAY = 86_400_000

interface PaymentRow {
  paidAt: number
  total: string
  status?: string
  refundedAt?: number
  refunded?: string
}

/** A Whop with one current term on the plan and the newest paid payment for it. */
function paidTerm(start: number, end: number, payment: PaymentRow): WhopSend {
  return async (url) => {
    if (url.pathname.endsWith("/memberships")) {
      return Response.json({
        data: [
          {
            id: "mem_term",
            member_id: "mber_term",
            variant_id: "plan_test",
            current_period_start: new Date(start).toISOString(),
            current_period_end: new Date(end).toISOString(),
          },
        ],
        page_info: { has_next_page: false },
      })
    }

    return Response.json({
      data: [
        {
          membership_id: "mem_term",
          status: payment.status ?? "paid",
          paid_at: new Date(payment.paidAt).toISOString(),
          refunded_at: payment.refundedAt ? new Date(payment.refundedAt).toISOString() : null,
          refunded_amount: payment.refunded ? { amount: payment.refunded } : null,
          total: { amount: payment.total },
        },
      ],
    })
  }
}

test("a fully discounted order pays for its term", async () => {
  const now = Date.now()
  const send = paidTerm(now - DAY, now + 29 * DAY, { paidAt: now - DAY, total: "0.00" })

  expect(await whopPaidUntil(ENV, "mber_term", now, send)).toBe(now + 29 * DAY)
})

test("a renewal charged days before its term starts pays for that term", async () => {
  const now = Date.now()
  const start = now - 60_000
  const send = paidTerm(start, now + 30 * DAY, { paidAt: start - 3 * DAY, total: "29.00" })

  expect(await whopPaidUntil(ENV, "mber_term", now, send)).toBe(now + 30 * DAY)
})

test("a refund, a negative total or a payment for an earlier term pays for nothing", async () => {
  const now = Date.now()
  const start = now - DAY
  const end = now + 29 * DAY
  const refunded = paidTerm(start, end, {
    paidAt: start,
    total: "29.00",
    refundedAt: now - 60_000,
    refunded: "29.00",
  })
  const negative = paidTerm(start, end, { paidAt: start, total: "-29.00" })
  const stale = paidTerm(start, end, { paidAt: start - 30 * DAY, total: "29.00" })
  const failed = paidTerm(start, end, { paidAt: start, total: "29.00", status: "failed" })

  expect(await whopPaidUntil(ENV, "mber_term", now, refunded)).toBe(0)
  expect(await whopPaidUntil(ENV, "mber_term", now, negative)).toBe(0)
  expect(await whopPaidUntil(ENV, "mber_term", now, stale)).toBe(0)
  expect(await whopPaidUntil(ENV, "mber_term", now, failed)).toBe(0)
})
