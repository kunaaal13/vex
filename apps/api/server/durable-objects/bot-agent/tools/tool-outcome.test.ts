import { expect, test } from "bun:test"

import { dispatchAfterPreparation, toolOutcome } from "./tool-outcome"

test("stopping during tool preparation prevents a new effect", async () => {
  const stop = new AbortController()
  const authority = Promise.withResolvers<string>()
  const starts: string[] = []
  const result = dispatchAfterPreparation(
    stop.signal,
    () => authority.promise,
    async (ready) => {
      starts.push(ready)

      return "started"
    },
  ).catch((cause: unknown) => cause)

  stop.abort()
  authority.resolve("ready")

  expect(await result).toBe(stop.signal.reason)
  expect(starts).toEqual([])
})

test("a Stop cannot undo an effect already handed off or repeat it", async () => {
  const stop = new AbortController()
  const started = Promise.withResolvers<void>()
  const result = Promise.withResolvers<string>()
  let starts = 0
  const request = dispatchAfterPreparation(
    stop.signal,
    async () => "ready",
    () => {
      starts++
      started.resolve()

      return result.promise
    },
  )

  await started.promise
  stop.abort()
  result.resolve("confirmed")

  expect(await request).toBe("confirmed")
  expect(starts).toBe(1)
})

test("a rejected interactive tool returns a failed outcome for the tool log", async () => {
  const outcome = await toolOutcome(async () => {
    throw new Error("Could not open the card")
  })

  expect(outcome).toEqual({ ok: false, output: "Could not open the card" })
})
