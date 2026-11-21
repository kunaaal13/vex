import { ANALYTICS_SESSION_COOKIE } from "@vex/core/analytics/session"
import { browserAnalyticsSession, type PosthogEnv } from "@vex/server/analytics/posthog"
import { type WelcomeThrottle, recordWelcomeAttempt } from "@vex/server/auth/welcome-limit"
import {
  type BuyerInvite,
  type WorkosEnv,
  invitePaidBuyer,
  missingWorkosSettings,
  workosCookiePassword,
} from "@vex/server/auth/workos"
import {
  type PurchaseState,
  missingWhopSettings,
  whopBuyerFor,
  whopEntitlement,
} from "@vex/server/entitlement/whop"
import { type Context, Hono } from "hono"
import { getCookie } from "hono/cookie"
import { z } from "zod"

import { escape, page } from "../pages/page"
import { readBody } from "../transport/read-body"

/** What the welcome page needs from outside itself, so a test can stand in for every call. */
export interface WelcomeDoor {
  /** Counts this attempt and names the cap it exceeded, or null when it may go on. */
  throttle(email: string, caller: string | null): Promise<WelcomeThrottle>
  /** Whether this address holds a live purchase of the plan. */
  purchaseFor(email: string): Promise<PurchaseState>
  /** Sends the invitation that opens an account for this address. */
  invite(email: string, analyticsSession?: string): Promise<BuyerInvite | void>
}

/** The form origin and optional buyer-journey capture configuration. */
export interface WelcomeEnv extends PosthogEnv {
  VEX_ORIGIN: string
}

const Email = z.email()

/** One address is the whole form; anything larger is not this page's submission. */
const WELCOME_BODY_MAX = 4 * 1024

const FORM = `<form method="post" action="/welcome">
<input type="email" name="email" autocomplete="email" inputmode="email" required placeholder="you@example.com" aria-label="Email you paid with">
<button class="button" type="submit">Send my invitation</button>
</form>`

/** A page that says what went wrong and keeps the form, since nothing was sent. */
function problem(status: 400 | 403 | 429 | 503, heading: string, message: string): Response {
  return page(
    heading,
    `<h1>${heading}</h1>
<p>${escape(message)}</p>
${FORM}`,
    status,
  )
}

/**
 * Where Whop sends a buyer after checkout: the address they paid with asks for the invitation that
 * opens Vex. The purchase check is what stops anyone else from using the page, and the invitation
 * still only reaches the address that holds it.
 */
export function welcomeRoutes<Bindings extends WelcomeEnv>(
  doorFor: (env: Bindings) => WelcomeDoor,
  complete: (
    task: Promise<BuyerInvite | void>,
    context: Context<{ Bindings: Bindings }>,
  ) => void | Promise<BuyerInvite | void> = (task) => task,
) {
  return new Hono<{ Bindings: Bindings }>()
    .get("/welcome", () =>
      page(
        "Welcome",
        `<h1>Welcome to Vex</h1>
<p>Enter the email you used at checkout.</p>
${FORM}
<a class="link" href="/sign-in">Already have an account? Sign in</a>`,
      ),
    )
    .get("/welcome/sent", () =>
      page(
        "Check your email",
        `<h1>Check your email</h1>
<p>If this is the email you used to buy Vex, look for a Vex invitation. Check spam if it is not in your inbox.</p>
<p>Already set up? <a class="link" href="/sign-in">Sign in</a>.</p>
<p>If the invitation did not arrive, message us from your Whop order for help.</p>`,
      ),
    )
    .post("/welcome", async (c) => {
      const origin = c.req.header("Origin")

      if (origin && origin !== new URL(c.env.VEX_ORIGIN).origin) {
        return problem(
          403,
          "That form came from another site",
          "Open this page from your purchase email, or enter the address again here.",
        )
      }

      const body = await readBody(c.req.raw.body, WELCOME_BODY_MAX)
      const parsed = Email.safeParse(
        body ? new URLSearchParams(new TextDecoder().decode(body)).get("email") : null,
      )

      if (!parsed.success) {
        return problem(
          400,
          "That address will not work",
          "Enter the full email address you paid Whop with.",
        )
      }

      const door = doorFor(c.env)
      const throttled = await door
        .throttle(parsed.data, c.req.header("CF-Connecting-IP") ?? null)
        .catch(() => {
          console.error("welcome: could not record the request")

          return "unavailable"
        })

      if (throttled === "unavailable") {
        return problem(503, "We cannot check that right now", "Try again in a minute.")
      }

      if (throttled) {
        return problem(429, "Too many attempts", "Wait an hour before trying this address again.")
      }

      const state = await door.purchaseFor(parsed.data)

      if (state === "unknown") {
        console.error("welcome: the payment check did not answer")

        return problem(
          503,
          "We cannot check that right now",
          "The payment check did not answer. Try again in a minute.",
        )
      }

      // A paid-only WorkOS call must not delay the confirmation or change its response.
      if (state === "paid") {
        const analyticsSession = browserAnalyticsSession(
          c.env,
          c.req.raw,
          getCookie(c, ANALYTICS_SESSION_COOKIE),
        )

        await complete(
          door.invite(parsed.data, analyticsSession).catch(() => {
            console.error("welcome: buyer invitation did not complete")
          }),
          c,
        )
      }

      c.header("Cache-Control", "no-store")

      return c.redirect("/welcome/sent", 303)
    })
}

/** The door Whop and WorkOS make: one cap, one purchase check, one invitation. */
export function welcomeDoorFor(env: WorkosEnv): WelcomeDoor {
  return {
    throttle: async (email, caller) =>
      recordWelcomeAttempt(
        env.DB,
        { caller, email, secret: workosCookiePassword(env) },
        Date.now(),
      ),
    async purchaseFor(email) {
      const missing = [...missingWhopSettings(env), ...missingWorkosSettings(env)]

      if (!env.WHOP_WORKOS_INVITER_ID?.trim()) missing.push("WHOP_WORKOS_INVITER_ID")

      if (missing.length > 0) {
        console.error(`welcome: missing ${missing.join(", ")}`)

        return "unknown"
      }

      return whopEntitlement(env).purchaseFor(email)
    },
    async invite(email, analyticsSession) {
      // Purchase details and WorkOS run after the uniform confirmation.
      const purchase = await whopBuyerFor(env, email)

      if (purchase === "unknown") throw new Error("Could not confirm the Whop payment")

      if (purchase === "unpaid") return undefined

      return invitePaidBuyer(env, email, purchase, analyticsSession)
    },
  }
}
