import { expect, test } from "bun:test"

import { createAvatarScheduler } from "./avatar-scheduler"

test("many avatars share one pending frame and release it when all pause", () => {
  const requests = new Map<number, (now: number) => void>()
  let sequence = 0
  const scheduler = createAvatarScheduler(
    (frame) => {
      requests.set(++sequence, frame)

      return sequence
    },
    (handle) => {
      requests.delete(handle)
    },
  )
  const first: number[] = []
  const second: number[] = []
  const stopFirst = scheduler.subscribe((now) => first.push(now))
  const stopSecond = scheduler.subscribe((now) => second.push(now))

  expect(requests.size).toBe(1)
  const frame = requests.get(1)

  requests.delete(1)
  frame?.(100)
  expect(first).toEqual([100])
  expect(second).toEqual([100])
  expect(requests.size).toBe(1)
  stopFirst()
  expect(requests.size).toBe(1)
  stopSecond()
  expect(requests.size).toBe(0)
  const stopAgain = scheduler.subscribe((now) => first.push(now))

  expect(requests.size).toBe(1)
  stopAgain()
  stopAgain()
  expect(requests.size).toBe(0)
})
