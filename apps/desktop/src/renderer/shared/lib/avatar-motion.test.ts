import { expect, test } from "bun:test"

import { avatarMotionActive } from "./avatar-motion"

test("both layers stop for any motion blocker", () => {
  for (const visible of [true, false]) {
    for (const focused of [true, false]) {
      for (const pageVisible of [true, false]) {
        for (const reduced of [true, false]) {
          expect(avatarMotionActive(visible, focused, pageVisible, reduced)).toBe(
            visible && focused && pageVisible && !reduced,
          )
        }
      }
    }
  }
})
