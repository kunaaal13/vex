import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"

import { useAsyncPoll } from "./use-async-poll"

interface PollProps {
  delay: number | null
}

afterEach(cleanup)

test("slow polls never overlap and paused polls cannot apply their results", async () => {
  const done = Promise.withResolvers<void>()
  let calls = 0
  let applied = 0
  const initialProps: PollProps = { delay: 5 }

  const { rerender } = renderHook(
    ({ delay }: PollProps) =>
      useAsyncPoll(async (signal) => {
        calls += 1
        await done.promise

        if (!signal.aborted) applied += 1
      }, delay),
    { initialProps },
  )

  await act(async () => {
    await Bun.sleep(40)
  })
  expect(calls).toBe(1)
  rerender({ delay: null })
  await act(async () => {
    done.resolve()
    await done.promise
  })
  expect(applied).toBe(0)
  await act(async () => {
    await Bun.sleep(20)
  })
  expect(calls).toBe(1)
})

test("unmount retires an in-flight poll", async () => {
  const done = Promise.withResolvers<void>()
  let applied = false

  const { unmount } = renderHook(() =>
    useAsyncPoll(async (signal) => {
      await done.promise
      applied = !signal.aborted
    }, 5),
  )

  await act(async () => {
    await Bun.sleep(20)
  })
  unmount()
  await act(async () => {
    done.resolve()
    await done.promise
  })
  expect(applied).toBe(false)
})

test("a failed tick is caught and polling continues", async () => {
  const recovered = Promise.withResolvers<string>()
  let firstTick = true

  renderHook(() =>
    useAsyncPoll(async () => {
      if (firstTick) {
        firstTick = false

        throw new Error("offline")
      }

      recovered.resolve("polled again")
    }, 5),
  )

  const result = await recovered.promise

  expect(result).toBe("polled again")
})
