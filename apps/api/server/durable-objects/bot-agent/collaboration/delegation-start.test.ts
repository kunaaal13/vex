import { expect, test } from "bun:test"

import { startDelegationOnce } from "./delegation-start"

function fixture() {
  let recorded = false
  const effects: string[] = []

  return {
    effects,
    steps: {
      recorded: () => recorded,
      recipient: async () => "recipient",
      scheduleExpiry: async () => {
        effects.push("schedule")
      },
      record: () => {
        effects.push("record")
        recorded = true

        return true
      },
      send: async (_to: string) => {
        effects.push("send")
      },
    },
  }
}

test("Stop while recipient startup is pending leaves no task or outbound send", async () => {
  const stop = new AbortController()
  const { effects, steps } = fixture()
  const ready = Promise.withResolvers<string>()
  const result = startDelegationOnce(stop.signal, {
    ...steps,
    recipient: () => ready.promise,
  }).catch((cause: unknown) => cause)

  stop.abort()
  ready.resolve("recipient")

  expect(await result).toBe(stop.signal.reason)
  expect(effects).toEqual([])
})

test("Stop during deadline setup cannot create or send a task", async () => {
  const stop = new AbortController()
  const { effects, steps } = fixture()
  const watching = Promise.withResolvers<void>()
  const deadline = Promise.withResolvers<void>()
  const result = startDelegationOnce(stop.signal, {
    ...steps,
    scheduleExpiry: () => {
      watching.resolve()

      return deadline.promise
    },
  }).catch((cause: unknown) => cause)

  await watching.promise
  stop.abort()
  deadline.resolve()

  expect(await result).toBe(stop.signal.reason)
  expect(effects).toEqual([])
})

test("a lost acknowledgment preserves the task and deadline without resending", async () => {
  const signal = new AbortController().signal
  const { effects, steps } = fixture()

  expect(
    await startDelegationOnce(signal, {
      ...steps,
      send: async () => {
        effects.push("send")

        throw new Error("acknowledgment unavailable")
      },
    }),
  ).toBe("unconfirmed")
  expect(await startDelegationOnce(signal, steps)).toBe("already_tracked")
  expect(effects).toEqual(["schedule", "record", "send"])
})

test("a failed deadline never leaves an untracked task pending", async () => {
  const signal = new AbortController().signal
  const { effects, steps } = fixture()
  const result = await startDelegationOnce(signal, {
    ...steps,
    scheduleExpiry: async () => {
      throw new Error("scheduler unavailable")
    },
  }).catch((cause: unknown) => cause)

  expect(result).toEqual(new Error("Could not prepare the delegation. No new task was sent."))
  expect(effects).toEqual([])
})
