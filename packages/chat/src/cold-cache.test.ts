import { expect, test } from "bun:test"

import { asksBeforeResuming, COLD_CONTEXT_TOKENS, COLD_IDLE_MS } from "./cold-cache"

const now = 10 * COLD_IDLE_MS

test("a long chat idle past the cache's life asks first", () => {
  expect(
    asksBeforeResuming({
      contextTokens: COLD_CONTEXT_TOKENS,
      lastTurnEndedAt: now - COLD_IDLE_MS,
      now,
    }),
  ).toBe(true)
})

test("a short chat, a recent turn or a running one sends right away", () => {
  const ended = now - COLD_IDLE_MS

  expect(
    asksBeforeResuming({ contextTokens: COLD_CONTEXT_TOKENS - 1, lastTurnEndedAt: ended, now }),
  ).toBe(false)
  expect(
    asksBeforeResuming({
      contextTokens: COLD_CONTEXT_TOKENS,
      lastTurnEndedAt: now - COLD_IDLE_MS + 1,
      now,
    }),
  ).toBe(false)
  expect(
    asksBeforeResuming({ contextTokens: COLD_CONTEXT_TOKENS, lastTurnEndedAt: null, now }),
  ).toBe(false)
  expect(asksBeforeResuming({ contextTokens: null, lastTurnEndedAt: ended, now })).toBe(false)
})
