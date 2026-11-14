import { describe, expect, test } from "bun:test"

import { eventAllowed, filteredOut, pointerValue } from "./webhook-filters"
import { deliveryEvent } from "./webhook-presets"
import type { DeliveryHeaders } from "./webhooks"

const HEADERS: DeliveryHeaders = {
  contentType: "application/json",
  deliveryId: null,
  hubSignature: null,
  kriyaSignature: null,
  kriyaTimestamp: null,
  linearSignature: null,
  stripeSignature: null,
  githubEvent: null,
  kriyaEvent: null,
}

describe("pointerValue", () => {
  const data = { a: { "b/c": [1, { "~d": true }] }, zero: 0 }

  test("follows keys, escapes and array indexes", () => {
    expect(pointerValue(data, "")).toEqual(data)
    expect(pointerValue(data, "/a/b~1c/0")).toBe(1)
    expect(pointerValue(data, "/a/b~1c/1/~0d")).toBe(true)
    expect(pointerValue(data, "/zero")).toBe(0)
  })

  test("is undefined for anything absent", () => {
    expect(pointerValue(data, "/a/b~1c/9")).toBeUndefined()
    expect(pointerValue(data, "/a/b~1c/01")).toBeUndefined()
    expect(pointerValue(data, "/missing/deeper")).toBeUndefined()
    expect(pointerValue(data, "/constructor")).toBeUndefined()
    expect(pointerValue(data, "a")).toBeUndefined()
  })
})

describe("deliveryEvent", () => {
  test("reads each sender's event type where it puts it", () => {
    expect(
      deliveryEvent("github", { ...HEADERS, githubEvent: "pull_request" }, { action: "closed" }),
    ).toEqual({ type: "pull_request", action: "closed" })
    expect(deliveryEvent("linear", HEADERS, { type: "Issue", action: "update" })).toEqual({
      type: "Issue",
      action: "update",
    })
    expect(deliveryEvent("stripe", HEADERS, { type: "invoice.paid", action: "x" })).toEqual({
      type: "invoice.paid",
      action: null,
    })
    expect(deliveryEvent("custom", { ...HEADERS, kriyaEvent: "deploy" }, { type: "x" })).toEqual({
      type: "deploy",
      action: null,
    })
    expect(deliveryEvent("github", HEADERS, {})).toBeNull()
  })
})

describe("filters", () => {
  const event = { type: "pull_request", action: "closed" }

  test("the allow-list takes a type or type.action; empty allows all", () => {
    expect(eventAllowed([], null)).toBe(true)
    expect(eventAllowed(["pull_request"], event)).toBe(true)
    expect(eventAllowed(["pull_request.closed"], event)).toBe(true)
    expect(eventAllowed(["pull_request.opened"], event)).toBe(false)
    expect(eventAllowed(["push"], null)).toBe(false)
  })

  test("names why a delivery was left out, without body values", () => {
    const payload = { pull_request: { merged: false }, secret: "s3cret" }

    expect(
      filteredOut({ events: ["pull_request"], match: [] }, { type: "push", action: null }, payload),
    ).toBe("Event push is not on the list")
    expect(
      filteredOut(
        { events: [], match: [{ pointer: "/pull_request/merged", equals: true }] },
        event,
        payload,
      ),
    ).toBe("/pull_request/merged is not true")
    expect(
      filteredOut(
        { events: [], match: [{ pointer: "/pull_request/merged", equals: false }] },
        event,
        payload,
      ),
    ).toBeNull()
  })
})
