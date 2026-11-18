import { expect, test } from "bun:test"

import type { WelcomeThrottle } from "@vex/server/auth/welcome-limit"
import { type BuyerInvite, WorkosUnavailable } from "@vex/server/auth/workos"
import type { PurchaseState } from "@vex/server/entitlement/whop"

import { type WelcomeDoor, welcomeRoutes } from "./welcome"

const ENV = { VEX_ORIGIN: "https://vex.test" } as const

interface DoorOptions {
  state?: PurchaseState
  invite?: BuyerInvite | Error
  throttle?: WelcomeThrottle
  invited?: string[]
  checked?: string[]
}

function door(options: DoorOptions = {}): WelcomeDoor {
  return {
    throttle: async () => options.throttle ?? null,
    purchaseFor: async (email) => {
      options.checked?.push(email)

      return options.state ?? "paid"
    },
    invite: async (email) => {
      if (options.invite instanceof Error) throw options.invite

      options.invited?.push(email)

      return options.invite ?? "sent"
    },
  }
}

const post = (body: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request("https://vex.test/welcome", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(body).toString(),
  })

test("the page asks for the address the buyer paid with", async () => {
  const response = await welcomeRoutes(() => door()).request("/welcome", {}, ENV)
  const html = await response.text()

  expect(response.status).toBe(200)
  expect(html).toContain('action="/welcome"')
  expect(html).toContain('name="email"')
})

test("a purchase sends one invitation and lands on the sent page", async () => {
  const invited: string[] = []
  const response = await welcomeRoutes(() => door({ invited })).request(
    post({ email: "buyer@example.com" }, { Origin: ENV.VEX_ORIGIN }),
    {},
    ENV,
  )

  expect(response.status).toBe(303)
  expect(response.headers.get("Location")).toBe("/welcome/sent")
  expect(invited).toEqual(["buyer@example.com"])
})

test("no purchase sends nothing and says so", async () => {
  const invited: string[] = []
  const response = await welcomeRoutes(() => door({ state: "unpaid", invited })).request(
    post({ email: "stranger@example.com" }),
    {},
    ENV,
  )

  expect(response.status).toBe(403)
  expect(await response.text()).toContain("No purchase found")
  expect(invited).toEqual([])
})

test("an unanswered check sends nothing", async () => {
  const invited: string[] = []
  const response = await welcomeRoutes(() => door({ state: "unknown", invited })).request(
    post({ email: "buyer@example.com" }),
    {},
    ENV,
  )

  expect(response.status).toBe(503)
  expect(invited).toEqual([])
})

test("an attempt over the cap spends no check and sends nothing", async () => {
  const invited: string[] = []
  const checked: string[] = []
  const response = await welcomeRoutes(() =>
    door({ invited, checked, throttle: "caller" }),
  ).request(post({ email: "buyer@example.com" }), {}, ENV)

  expect(response.status).toBe(429)
  expect(await response.text()).toContain("Too many attempts")
  expect(checked).toEqual([])
  expect(invited).toEqual([])
})

test("an invitation WorkOS could not send answers a retry, not a success", async () => {
  const response = await welcomeRoutes(() => door({ invite: new WorkosUnavailable() })).request(
    post({ email: "buyer@example.com" }),
    {},
    ENV,
  )

  expect(response.status).toBe(503)
  expect(await response.text()).toContain("could not send the invitation")
})

test("an address that already has an account is told to sign in", async () => {
  const response = await welcomeRoutes(() => door({ invite: "existing" })).request(
    post({ email: "renewal@example.com" }),
    {},
    ENV,
  )
  const html = await response.text()

  expect(response.status).toBe(200)
  expect(html).toContain("You already have an account")
  expect(html).toContain('href="/sign-in"')
})

test("an address that is not an address is refused before any check", async () => {
  const checked: string[] = []
  const response = await welcomeRoutes(() => door({ checked })).request(
    post({ email: "buyer" }),
    {},
    ENV,
  )

  expect(response.status).toBe(400)
  expect(checked).toEqual([])
})

test("a form posted from another site never reaches the payment check", async () => {
  const checked: string[] = []
  const response = await welcomeRoutes(() => door({ checked })).request(
    post({ email: "buyer@example.com" }, { Origin: "https://elsewhere.test" }),
    {},
    ENV,
  )

  expect(response.status).toBe(403)
  expect(checked).toEqual([])
})
