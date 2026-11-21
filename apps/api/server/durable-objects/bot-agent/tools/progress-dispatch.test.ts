import { expect, test } from "bun:test"

import { notifyMeOutput, notifyPushAllowed } from "@vex/core/tools/notify-me"

import { requestProgressPush } from "./progress-dispatch"

function fixture() {
  const stop = new AbortController()
  const recipient = Promise.withResolvers<string | null>()
  let lastPush: number | undefined
  let watching = false
  const sends: string[] = []

  return {
    stop,
    recipient,
    sends,
    lastClaim: () => lastPush,
    watch: () => {
      watching = true
    },
    push: () =>
      requestProgressPush(stop.signal, {
        allowed: (now) => !watching && notifyPushAllowed(lastPush, now),
        prepare: () => recipient.promise,
        claim: (now) => {
          lastPush = now
        },
        send: async (to) => {
          sends.push(to)
        },
      }),
  }
}

test("a Stop during preparation causes neither a push nor a cooldown claim", async () => {
  const { stop, recipient, push, sends, lastClaim } = fixture()
  const request = push()

  stop.abort()
  recipient.resolve("recipient")

  expect(await request).toBe(false)
  expect(sends).toEqual([])
  expect(lastClaim()).toBeUndefined()
})

test("opening the chat while the recipient loads suppresses the push", async () => {
  const { recipient, push, watch, sends, lastClaim } = fixture()
  const request = push()

  watch()
  recipient.resolve("recipient")

  expect(await request).toBe(false)
  expect(sends).toEqual([])
  expect(lastClaim()).toBeUndefined()
})

test("two prepared progress updates share one push slot", async () => {
  const { recipient, push, sends } = fixture()
  const first = push()
  const second = push()

  recipient.resolve("recipient")

  expect(await Promise.all([first, second])).toEqual([true, false])
  expect(sends).toEqual(["recipient"])
  expect(notifyMeOutput(true)).toContain("delivery is not confirmed")
})
