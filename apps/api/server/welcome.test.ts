import { expect, test } from "bun:test"

import { WorkosUnavailable } from "@vex/server/auth/workos"
import type { PurchaseState } from "@vex/server/entitlement/whop"

import { type WelcomeDoor, welcomeRoutes } from "./welcome"

const ENV = { VEX_ORIGIN: "https://vex.test" }

function door(state: PurchaseState, invited: string[] = [], fail?: Error): WelcomeDoor {
  return {
    purchaseFor: async () => state,
    invite: async (email) => {
      if (fail) throw fail

      invited.push(email)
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
  const response = await welcomeRoutes(() => door("unpaid")).request("/welcome", {}, ENV)
  const html = await response.text()

  expect(response.status).toBe(200)
  expect(html).toContain('action="/welcome"')
  expect(html).toContain('name="email"')
})

test("a purchase sends one invitation and lands on the sent page", async () => {
  const invited: string[] = []
  const response = await welcomeRoutes(() => door("paid", invited)).request(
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
  const response = await welcomeRoutes(() => door("unpaid", invited)).request(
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
  const response = await welcomeRoutes(() => door("unknown", invited)).request(
    post({ email: "buyer@example.com" }),
    {},
    ENV,
  )

  expect(response.status).toBe(503)
  expect(invited).toEqual([])
})

test("an invitation WorkOS could not send answers a retry, not a success", async () => {
  const response = await welcomeRoutes(() => door("paid", [], new WorkosUnavailable())).request(
    post({ email: "buyer@example.com" }),
    {},
    ENV,
  )

  expect(response.status).toBe(503)
  expect(await response.text()).toContain("could not send the invitation")
})

test("an address that is not an address is refused before any check", async () => {
  let checked = 0
  const response = await welcomeRoutes(() => ({
    purchaseFor: async () => {
      checked += 1

      return "paid"
    },
    invite: async () => {},
  })).request(post({ email: "buyer" }), {}, ENV)

  expect(response.status).toBe(400)
  expect(checked).toBe(0)
})

test("a form posted from another site never reaches the payment check", async () => {
  let checked = 0
  const response = await welcomeRoutes(() => ({
    purchaseFor: async () => {
      checked += 1

      return "paid"
    },
    invite: async () => {},
  })).request(post({ email: "buyer@example.com" }, { Origin: "https://elsewhere.test" }), {}, ENV)

  expect(response.status).toBe(403)
  expect(checked).toBe(0)
})
