import { expect, test } from "bun:test"

import { launchPreparedHandoff, runBrowserHandoff } from "./browser-handoff-flow"

test("Stop during ordinary page setup starts no recording or handoff", async () => {
  const stop = new AbortController()
  const page = Promise.withResolvers<void>()
  const calls: string[] = []
  const run = runBrowserHandoff(stop.signal, {
    prepare: () => page.promise,
    startRecording: async () => {
      calls.push("record")

      return null
    },
    historyIndex: async () => {
      calls.push("history")

      return 0
    },
    handOver: async () => {
      calls.push("handoff")

      return { decision: "allow", reason: null }
    },
  }).catch((cause: unknown) => cause)

  stop.abort()
  page.resolve()

  expect(await run).toBe(stop.signal.reason)
  expect(calls).toEqual([])
})

test("Stop during history setup cleans the owned recording without starting handoff", async () => {
  const stop = new AbortController()
  const readingHistory = Promise.withResolvers<void>()
  const history = Promise.withResolvers<number>()
  const calls: string[] = []
  const run = runBrowserHandoff(stop.signal, {
    prepare: async () => {},
    startRecording: async () => {
      calls.push("record")

      return async () => {
        calls.push("stop recording")

        return { pages: [], events: [] }
      }
    },
    historyIndex: () => {
      readingHistory.resolve()

      return history.promise
    },
    handOver: async () => {
      calls.push("handoff")

      return { decision: "allow", reason: null }
    },
  }).catch((cause: unknown) => cause)

  await readingHistory.promise
  stop.abort()
  history.resolve(2)

  expect(await run).toBe(stop.signal.reason)
  expect(calls).toEqual(["record", "stop recording"])
})

test("the workflow does not clean up a recording it did not acquire", async () => {
  const stop = new AbortController()
  const run = await runBrowserHandoff(stop.signal, {
    prepare: async () => {},
    startRecording: async () => null,
    historyIndex: async () => {
      throw new Error("not reached")
    },
    handOver: async () => {
      throw new Error("not reached")
    },
  }).catch((cause: unknown) => cause)

  expect(run).toEqual(new Error("This tab already has a recording."))
})

test("Stop during alarm scheduling prevents Live View from launching", async () => {
  const stop = new AbortController()
  const alarm = Promise.withResolvers<void>()
  let launches = 0

  const run = launchPreparedHandoff(
    stop.signal,
    () => alarm.promise,
    () => {
      launches++
    },
  ).catch((cause: unknown) => cause)

  stop.abort()
  alarm.resolve()

  expect(await run).toBe(stop.signal.reason)
  expect(launches).toBe(0)
})
