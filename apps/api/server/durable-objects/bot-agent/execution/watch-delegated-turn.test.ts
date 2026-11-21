import { expect, test } from "bun:test"

import { DELEGATION_SILENCE_MS } from "@vex/core/tools/delegation"

import { watchDelegatedTurn } from "./watch-delegated-turn"

function fixture(remote: boolean, stop: () => Promise<boolean>, waitingOnUser = false) {
  let check: (() => void) | undefined
  let cancelledWatch = false
  let stopRequests = 0

  return {
    run: async () => {
      check?.()
      check?.()
    },
    watch: {
      sample: () => ({ lastActivity: Date.now() - DELEGATION_SILENCE_MS, waitingOnUser, remote }),
      stop: () => {
        stopRequests++

        return stop()
      },
      every: (callback: () => void) => {
        check = callback

        return () => {
          cancelledWatch = true
        }
      },
    },
    state: () => ({ cancelledWatch, stopRequests }),
  }
}

test("a quiet remote turn cannot be retried based on accepted stop intent alone", async () => {
  const { run, watch, state } = fixture(true, async () => true)

  expect(await watchDelegatedTurn(run, watch)).toBe("stop_unconfirmed")
  expect(state()).toEqual({ stopRequests: 1, cancelledWatch: true })
})

test("local settlement with a failed cancellation is not eligible for a retry", async () => {
  const { run, watch, state } = fixture(false, async () => {
    throw new Error("cancellation unavailable")
  })

  expect(await watchDelegatedTurn(run, watch)).toBe("stop_unconfirmed")
  expect(state()).toEqual({ stopRequests: 1, cancelledWatch: true })
})

test("local cancellation and settlement retain the existing retry outcome", async () => {
  const { run, watch, state } = fixture(false, async () => true)

  expect(await watchDelegatedTurn(run, watch)).toBe("stalled")
  expect(state()).toEqual({ stopRequests: 1, cancelledWatch: true })
})

test("the watchdog never cancels a turn waiting on the user", async () => {
  const { run, watch, state } = fixture(true, async () => true, true)

  expect(await watchDelegatedTurn(run, watch)).toBe("finished")
  expect(state()).toEqual({ stopRequests: 0, cancelledWatch: true })
})

test("an unsettled remote Stop RPC does not hold the result open", async () => {
  const { run, watch, state } = fixture(true, () => new Promise(() => {}))

  expect(await watchDelegatedTurn(run, watch)).toBe("stop_unconfirmed")
  expect(state()).toEqual({ stopRequests: 1, cancelledWatch: true })
})
