import { expect, test } from "bun:test"

import { CRASH_WINDOW_MS, recoveryStep } from "./renderer-recovery"

test("recoveryStep ignores a clean exit", () => {
  expect(recoveryStep({ reason: "clean-exit", crashes: [], now: 1000 })).toEqual({
    kind: "ignore",
  })
})

test("recoveryStep reloads with a growing wait, then asks after three crashes", () => {
  const first = recoveryStep({ reason: "crashed", crashes: [], now: 1000 })

  expect(first).toEqual({ kind: "reload", delayMs: 500, crashes: [1000] })

  const second = recoveryStep({ reason: "oom", crashes: [1000], now: 2000 })

  expect(second).toEqual({ kind: "reload", delayMs: 2000, crashes: [1000, 2000] })

  const third = recoveryStep({ reason: "killed", crashes: [1000, 2000], now: 3000 })

  expect(third).toEqual({ kind: "reload", delayMs: 5000, crashes: [1000, 2000, 3000] })

  const fourth = recoveryStep({ reason: "crashed", crashes: [1000, 2000, 3000], now: 4000 })

  expect(fourth).toEqual({ kind: "ask", crashes: [1000, 2000, 3000, 4000] })
})

test("recoveryStep forgets crashes older than the window", () => {
  const now = 10 * CRASH_WINDOW_MS
  const old = now - CRASH_WINDOW_MS
  const step = recoveryStep({ reason: "crashed", crashes: [old, old, old], now })

  expect(step).toEqual({ kind: "reload", delayMs: 500, crashes: [now] })
})
