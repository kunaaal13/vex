import { z } from "zod"

/**
 * What a payment provider says about an address: it holds a purchase, it does not, or nobody could
 * tell. Only `paid` admits anyone, so an outage never opens the door.
 */
export type PurchaseState = "paid" | "unpaid" | "unknown"

/** The one question Vex asks a payment provider before it lets a buyer in. */
export interface Entitlement {
  /** Whether this address holds a live purchase of the plan. */
  purchaseFor(email: string): Promise<PurchaseState>
}

/** The Whop settings a purchase check needs; both come from the account that sells the plan. */
export interface WhopEnv {
  /** A company API key from the Whop developer dashboard, `apik_…`. */
  WHOP_API_KEY?: string
  /** The plan a purchase must be on, `plan_…`. */
  WHOP_PLAN_ID?: string
  /** Local development can use Whop's isolated payment sandbox. */
  WHOP_SANDBOX?: string
  VEX_ORIGIN?: string
}

/** The one Whop request the check makes, named so a test can answer in its place. */
export type WhopSend = (url: URL, init: { headers: Record<string, string> }) => Promise<Response>

const MEMBERS_URL = "https://api.whop.com/api/v1/members"
const SANDBOX_MEMBERS_URL = "https://sandbox-api.whop.com/api/v1/members"
// This is the Whop version that renamed `plan_ids` to `variant_ids` for List Members.
const MEMBERS_API_VERSION = "2026-10-27-2"

const Members = z.object({
  data: z.array(z.object({ id: z.string().optional(), email: z.string().nullable() })),
  page_info: z.object({ has_next_page: z.boolean() }),
})

/** The Whop setting names this environment is missing, so a failure can name the one to set. */
export function missingWhopSettings(env: WhopEnv): string[] {
  return [
    ...(env.WHOP_API_KEY ? [] : ["WHOP_API_KEY"]),
    ...(env.WHOP_PLAN_ID ? [] : ["WHOP_PLAN_ID"]),
  ]
}

function whopUrl(env: WhopEnv, path: string): URL | null {
  const sandbox = env.WHOP_SANDBOX === "1"
  const loopback = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.VEX_ORIGIN ?? "")

  if (!env.WHOP_API_KEY || !env.WHOP_PLAN_ID || (sandbox && !loopback)) return null

  return new URL(path, sandbox ? SANDBOX_MEMBERS_URL : MEMBERS_URL)
}

async function whopRead<T>(
  env: WhopEnv,
  schema: z.ZodType<T>,
  path: string,
  query: Record<string, string>,
  send: WhopSend = sendRequest,
  version = "2026-11-17-3",
): Promise<T | null> {
  const url = whopUrl(env, path)

  if (!url || !env.WHOP_API_KEY) return null

  url.search = new URLSearchParams(query).toString()
  const response = await send(url, {
    headers: { Authorization: `Bearer ${env.WHOP_API_KEY}`, "Api-Version-Date": version },
  }).catch(() => null)

  if (!response?.ok) return null

  const parsed = schema.safeParse(await response.json().catch(() => null))

  return parsed.success ? parsed.data : null
}

async function memberFor(env: WhopEnv, email: string, send?: WhopSend) {
  if (!env.WHOP_PLAN_ID) return "unknown"

  const address = email.trim().toLowerCase()
  const members = await whopRead(
    env,
    Members,
    "members",
    {
      query: address,
      membership_status: "active",
      variant_ids: env.WHOP_PLAN_ID,
      first: "100",
    },
    send,
    MEMBERS_API_VERSION,
  )

  if (!members || members.page_info.has_next_page) return "unknown"

  const matched = members.data.find((member) => member.email?.trim().toLowerCase() === address)

  if (matched) return matched

  // Whop leaves the address off a member the key cannot read, so those rows cannot rule a buyer out.
  return members.data.some((member) => !member.email?.trim()) ? "unknown" : null
}

/** Whether Whop reports an active membership for the submitted address. */
export function whopEntitlement(env: WhopEnv, send: WhopSend = sendRequest): Entitlement {
  return {
    async purchaseFor(email) {
      const member = await memberFor(env, email, send)

      if (member === "unknown") return "unknown"

      return member ? "paid" : "unpaid"
    },
  }
}

const Memberships = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      member_id: z.string().nullable(),
      variant_id: z.string(),
      current_period_start: z.iso.datetime({ offset: true }).nullable(),
      current_period_end: z.iso.datetime({ offset: true }).nullable(),
    }),
  ),
  page_info: z.object({ has_next_page: z.boolean() }),
})
const Amount = z.object({ amount: z.string().regex(/^-?\d+(?:\.\d+)?$/) })
const Payments = z.object({
  data: z.array(
    z.object({
      membership_id: z.string().nullable(),
      status: z.string(),
      paid_at: z.iso.datetime({ offset: true }).nullable(),
      refunded_at: z.iso.datetime({ offset: true }).nullable(),
      refunded_amount: Amount.nullable(),
      total: Amount,
    }),
  ),
})

/**
 * How long before its term a payment can still pay for it. Whop charges a renewal before the period
 * starts, and records the first order seconds before the checkout term.
 */
const EARLY_PAYMENT_MS = 7 * 24 * 60 * 60_000

/** The verified buyer membership identity and the end of its current paid term. */
export interface WhopPurchase {
  memberId: string
  paidUntil: number
}

/**
 * Checks the member's paid terms for the configured variant, regardless of auto-renewal.
 * A refunded term is excluded even while Whop still reports membership access. A $0 order (a full
 * coupon) pays for its term, and so does a renewal charged up to a week before the term starts.
 * Null means Whop could not establish the current payment state. Zero means no paid term.
 */
export async function whopPaidUntil(
  env: WhopEnv,
  memberId: string,
  now: number,
  send?: WhopSend,
): Promise<number | null> {
  if (!env.WHOP_PLAN_ID) return null

  const variant = env.WHOP_PLAN_ID
  const memberships = await whopRead(
    env,
    Memberships,
    "memberships",
    { member_id: memberId, variant_id: variant, first: "10" },
    send,
  )

  if (!memberships || memberships.page_info.has_next_page) return null

  const current = memberships.data
    .flatMap((membership) => {
      if (membership.member_id !== memberId || membership.variant_id !== variant) return []

      if (!membership.current_period_end || !membership.current_period_start) return []

      const end = Date.parse(membership.current_period_end)
      const start = Date.parse(membership.current_period_start)

      return start <= now && end > now ? [{ id: membership.id, start, end }] : []
    })
    .toSorted((a, b) => b.end - a.end)

  for (const term of current) {
    const earliest = term.start - EARLY_PAYMENT_MS
    const payments = await whopRead(
      env,
      Payments,
      "payments",
      {
        membership_id: term.id,
        variant_id: variant,
        status: "paid",
        order: "paid_at",
        direction: "desc",
        first: "1",
      },
      send,
    )

    if (!payments) return null

    const [payment] = payments.data

    if (
      !payment ||
      payment.membership_id !== term.id ||
      payment.status !== "paid" ||
      !payment.paid_at
    )
      continue

    const paid = Date.parse(payment.paid_at)

    if (paid < earliest || paid > now || Number(payment.total.amount) < 0) continue

    if (payment.refunded_at || Number(payment.refunded_amount?.amount ?? "0") !== 0) continue

    return term.end
  }

  return 0
}

/** Resolve a checkout email to a currently paid grant. */
export async function whopBuyerFor(
  env: WhopEnv,
  email: string,
): Promise<WhopPurchase | "unpaid" | "unknown"> {
  const member = await memberFor(env, email)

  if (member === "unknown") return "unknown"

  if (!member) return "unpaid"

  if (!member.id) return "unknown"

  const paidUntil = await whopPaidUntil(env, member.id, Date.now())

  if (paidUntil === null) return "unknown"

  return paidUntil === 0 ? "unpaid" : { memberId: member.id, paidUntil }
}

/** Whop over the network, which is what production uses. */
const sendRequest: WhopSend = (url, init) =>
  fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(8_000) })
