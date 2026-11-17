import { expect, test } from "bun:test"

import { createIconPhase } from "./icon-phase"

test("hover resumes at the same frame after a long pause", () => {
  const phase = createIconPhase(2)

  expect(phase.advance(1000)).toBe(0.6)
  expect(phase.advance(1050)).toBeCloseTo(0.7)
  phase.pause()
  expect(phase.current()).toBeCloseTo(0.7)
  expect(phase.advance(9000)).toBeCloseTo(0.7)
  expect(phase.advance(9050)).toBeCloseTo(0.8)
})

test("appearance reads do not advance phase and reduced motion resets it", () => {
  const phase = createIconPhase(1)

  phase.advance(0)
  phase.advance(50)
  expect(phase.current()).toBeCloseTo(0.65)
  expect(phase.current()).toBeCloseTo(0.65)
  phase.reset()
  expect(phase.current()).toBe(0.6)
  expect(phase.advance(50000)).toBe(0.6)
})

test("long event-loop stalls cannot jump the icon through seconds of motion", () => {
  const phase = createIconPhase(1)

  phase.advance(0)
  expect(phase.advance(5000)).toBeCloseTo(0.7)
})
