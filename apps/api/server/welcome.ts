import { type WelcomeThrottle, recordWelcomeAttempt } from "@vex/server/auth/welcome-limit"
import { type BuyerInvite, WorkosUnavailable, inviteBuyer } from "@vex/server/auth/workos"
import { type PurchaseState, whopEntitlement } from "@vex/server/entitlement/whop"
import { Hono } from "hono"
import { z } from "zod"

import { escape, page } from "./page"
import { readBody } from "./transport/read-body"

/** What the welcome page needs from outside itself, so a test can stand in for every call. */
export interface WelcomeDoor {
  /** Counts this attempt and names the cap it exceeded, or null when it may go on. */
  throttle(email: string, caller: string | null): Promise<WelcomeThrottle>
  /** Whether this address holds a live purchase of the plan. */
  purchaseFor(email: string): Promise<PurchaseState>
  /** Sends the invitation that opens an account for this address. */
  invite(email: string): Promise<BuyerInvite>
}

/** The one Worker setting the welcome page itself reads: the origin a form may be posted from. */
export interface WelcomeEnv {
  VEX_ORIGIN: string
}

/** What the real door needs: the origin, the WorkOS settings, and the Whop settings it may not have. */
export interface WelcomeSettings extends WelcomeEnv {
  DB: D1Database
  OWNER_EMAIL: string
  WHOP_API_KEY?: string
  WHOP_PLAN_ID?: string
  WORKOS_API_KEY: string
  WORKOS_CLIENT_ID: string
  WORKOS_COOKIE_PASSWORD: string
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
) {
  return new Hono<{ Bindings: Bindings }>()
    .get("/welcome", () =>
      page(
        "Welcome",
        `<h1>Welcome to Vex</h1>
<p>Enter the email you paid Whop with. The invitation goes there, and the invitation is how you sign in.</p>
${FORM}`,
      ),
    )
    .get("/welcome/sent", () =>
      page(
        "Invitation sent",
        `<h1>Check your email</h1>
<p>The invitation is on its way to the address you paid with. Open it to set up your account.</p>
<p>Already set up? <a class="link" href="/sign-in">Sign in</a>.</p>`,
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
      const throttled = await door.throttle(parsed.data, c.req.header("CF-Connecting-IP") ?? null)

      if (throttled) {
        return problem(429, "Too many attempts", "Wait an hour before trying this address again.")
      }

      const state = await door.purchaseFor(parsed.data)

      if (state === "unpaid") {
        return problem(
          403,
          "No purchase found",
          "There is no active Vex subscription for that address. Use the email you paid Whop with. Paid with a different one? Message us on Whop from your order.",
        )
      }

      if (state === "unknown") {
        return problem(
          503,
          "We cannot check that right now",
          "The payment check did not answer. Try again in a minute.",
        )
      }

      let invite: BuyerInvite

      try {
        invite = await door.invite(parsed.data)
      } catch (error) {
        if (!(error instanceof WorkosUnavailable)) throw error

        return problem(503, "We could not send the invitation", "Try again in a minute.")
      }

      // WorkOS cannot invite an address that already has an identity, and renewing customers do.
      if (invite === "existing") {
        return page(
          "You already have an account",
          `<h1>You already have an account</h1>
<p>That address is already set up on Vex. Sign in with it instead of waiting for an invitation.</p>
<a class="button" href="/sign-in">Sign in</a>`,
        )
      }

      return c.redirect("/welcome/sent", 303)
    })
}

/** The door Whop and WorkOS make: one cap, one purchase check, one invitation. */
export function welcomeDoorFor(env: WelcomeSettings): WelcomeDoor {
  return {
    throttle: (email, caller) => recordWelcomeAttempt(env.DB, { caller, email }, Date.now()),
    purchaseFor: (email) => whopEntitlement(env).purchaseFor(email),
    invite: (email) => inviteBuyer(env, email),
  }
}
