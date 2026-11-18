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
  data: z.array(z.object({ email: z.string().nullable() })),
  page_info: z.object({ has_next_page: z.boolean() }),
})

/** The Whop setting names this environment is missing, so a failure can name the one to set. */
export function missingWhopSettings(env: WhopEnv): string[] {
  return [
    ...(env.WHOP_API_KEY ? [] : ["WHOP_API_KEY"]),
    ...(env.WHOP_PLAN_ID ? [] : ["WHOP_PLAN_ID"]),
  ]
}

/**
 * Whop is where the purchase is. One request asks for the members holding an active membership on
 * the plan that matches this address, and only a member whose own address comes back is let in.
 */
export function whopEntitlement(env: WhopEnv, send: WhopSend = sendRequest): Entitlement {
  return {
    async purchaseFor(email) {
      const { WHOP_API_KEY, WHOP_PLAN_ID } = env

      if (!WHOP_API_KEY || !WHOP_PLAN_ID) {
        const missing = missingWhopSettings(env)

        console.error(`entitlement: Whop is not configured; missing ${missing.join(", ")}`)

        return "unknown"
      }

      const address = email.trim().toLowerCase()
      const sandbox = env.WHOP_SANDBOX === "1"
      const loopback = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.VEX_ORIGIN ?? "")

      if (sandbox && !loopback) return "unknown"

      const url = new URL(sandbox ? SANDBOX_MEMBERS_URL : MEMBERS_URL)

      url.searchParams.set("query", address)
      url.searchParams.set("membership_status", "active")
      url.searchParams.append("variant_ids", WHOP_PLAN_ID)
      url.searchParams.set("first", "100")

      const response = await send(url, {
        headers: {
          Authorization: `Bearer ${WHOP_API_KEY}`,
          "Api-Version-Date": MEMBERS_API_VERSION,
        },
      }).catch(() => null)

      if (!response?.ok) return "unknown"

      const parsed = Members.safeParse(await response.json().catch(() => null))

      if (!parsed.success) return "unknown"

      // A truncated page cannot say this address was not in it.
      if (parsed.data.page_info.has_next_page) return "unknown"

      // The query also matches names, so the address itself has to come back.
      const found = parsed.data.data.some(
        (member) => member.email?.trim().toLowerCase() === address,
      )

      return found ? "paid" : "unpaid"
    },
  }
}

/** Whop over the network, which is what production uses. */
const sendRequest: WhopSend = (url, init) =>
  fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(8_000) })
