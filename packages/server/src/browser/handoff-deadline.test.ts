import { expect, test } from "bun:test"

import { handoffDeadline } from "./handoff-deadline"

function fixture(started = Promise.resolve()) {
  const terminal = Promise.withResolvers<string>()
  const timers: { delayMs: number; expire: () => void; canceled: boolean }[] = []
  const retired: string[] = []
  const operation = handoffDeadline({
    started,
    ended: terminal.promise,
    deadlineMs: 1_805_000,
    graceMs: 5_000,
    expire: () => {
      retired.push("original session")

      return "unconfirmed"
    },
    schedule: (delayMs, expire) => {
      const timer = { delayMs, expire, canceled: false }

      timers.push(timer)

      return () => {
        timer.canceled = true
      }
    },
  })

  return { operation, terminal, timers, retired }
}

test("Stop bounds an accepted handoff with no terminal event and retires only its session", async () => {
  const { operation, terminal, timers, retired } = fixture()

  operation.finishSoon()
  operation.finishSoon()
  expect(timers.map((timer) => timer.delayMs)).toEqual([1_805_000, 5_000])
  expect(timers[0]?.canceled).toBe(true)

  timers[0]?.expire()
  expect(retired).toEqual([])

  timers[1]?.expire()
  expect(await operation.result).toBe("unconfirmed")
  expect(retired).toEqual(["original session"])

  terminal.resolve("late")
  operation.finishSoon()
  expect(timers).toHaveLength(2)
})

test("a native terminal result releases the timer without retiring the session", async () => {
  const { operation, terminal, timers, retired } = fixture(new Promise(() => {}))

  operation.finishSoon()
  terminal.resolve("done")
  expect(await operation.result).toBe("done")
  expect(timers.every((timer) => timer.canceled)).toBe(true)

  timers.forEach((timer) => timer.expire())
  expect(retired).toEqual([])
})
