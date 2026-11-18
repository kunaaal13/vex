import { expect, test } from "bun:test"

import { joinAvatarFrame, leaveAvatarFrame, paintAvatarFrame } from "./avatar-frame-share"

// Happy DOM's canvas has no 2D context, so these tests read the frame's own bookkeeping: which
// canvases joined it and which tick it was painted for, rather than its pixels.
function canvas(): HTMLCanvasElement {
  return document.createElement("canvas")
}

test("avatars of one look join one frame and it is painted once a tick", () => {
  const first = canvas()
  const second = canvas()
  const shareA = joinAvatarFrame("look|28", first, 56, () => undefined, canvas)
  const shareB = joinAvatarFrame("look|28", second, 56, () => undefined, canvas)

  expect(shareA).toBe(shareB)
  expect(shareA.targets.size).toBe(2)

  paintAvatarFrame(shareA, 100)
  expect(shareA.painted).toBe(100)

  // A second avatar asking on the same tick is served by the paint that already happened.
  paintAvatarFrame(shareB, 100)
  expect(shareA.painted).toBe(100)

  paintAvatarFrame(shareB, 116)
  expect(shareA.painted).toBe(116)

  leaveAvatarFrame(shareA, first)
  expect(shareA.targets.size).toBe(1)
  leaveAvatarFrame(shareB, second)

  // The last avatar leaving drops the frame, so a later one starts its own.
  const shareC = joinAvatarFrame("look|28", canvas(), 56, () => undefined, canvas)

  expect(shareC).not.toBe(shareA)
  leaveAvatarFrame(shareC, shareC.targets.values().next().value as HTMLCanvasElement)
})

test("a different look draws on its own frame", () => {
  const small = joinAvatarFrame("look|24", canvas(), 48, () => undefined, canvas)
  const large = joinAvatarFrame("look|28", canvas(), 56, () => undefined, canvas)

  expect(small).not.toBe(large)
  expect(small.pixels).toBe(48)
  expect(large.pixels).toBe(56)
})
