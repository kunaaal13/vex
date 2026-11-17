import { expect, test } from "bun:test"

import { createAvatarClock } from "./avatar-clock"

test("late mounts and returning copies share phase without double advancing a frame", () => {
  const clock = createAvatarClock()
  const stopSidebar = clock.start(0)

  expect(clock.read(50)).toBe(0.05)
  const stopCenter = clock.start(50)

  expect(clock.read(50)).toBe(0.05)
  expect(clock.read(100)).toBe(0.1)
  expect(clock.read(100)).toBe(0.1)
  stopCenter(100)
  expect(clock.read(150)).toBeCloseTo(0.15)
  const stopReturning = clock.start(150)

  expect(clock.read(150)).toBeCloseTo(0.15)
  stopSidebar(150)
  stopReturning(150)
  stopReturning(200)
  expect(clock.read(10000)).toBeCloseTo(0.15)
  const stopResumed = clock.start(10000)

  expect(clock.read(10050)).toBeCloseTo(0.2)
  stopResumed(10050)
})

test("a stalled frame cannot advance motion by seconds", () => {
  const clock = createAvatarClock()
  const stop = clock.start(0)

  expect(clock.read(10000)).toBe(0.1)
  expect(clock.read(10000)).toBe(0.1)
  stop(10000)
})
