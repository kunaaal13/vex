import { expect, test } from "bun:test"

import { EDGE_RETRY_DELAYS_MS, nextEdgeRetry } from "./edge-retry"
import { classifyUserError, isEdgeBlocked } from "./user-errors"

const CLAUDE = { label: "Claude Code", subscription: true }

test("a Cloudflare 403 page is an edge block, not a refused sign-in", () => {
  const raw = "API Error: 403 <html><title>Just a moment...</title>"

  expect(isEdgeBlocked(raw)).toBe(true)
  expect(classifyUserError(raw, CLAUDE).kind).toBe("blocked")
  expect(classifyUserError("API Error: 403 authentication_failed", CLAUDE).kind).toBe("signin")
})

test("retries three times after the first block, then stops", () => {
  const first = nextEdgeRetry(7, "client-1")

  expect(first).toEqual({ clientId: "edge:7:1", attempt: 1, delayMs: EDGE_RETRY_DELAYS_MS[0] ?? 0 })
  expect(nextEdgeRetry(9, "edge:7:1")?.clientId).toBe("edge:7:2")
  expect(nextEdgeRetry(10, "edge:7:2")?.clientId).toBe("edge:7:3")
  expect(nextEdgeRetry(11, "edge:7:3")).toBeNull()
})
