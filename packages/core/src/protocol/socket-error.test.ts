import { expect, test } from "bun:test"

import { socketError } from "./socket-error"

test("socket errors prefix messages with the machine-readable code", () => {
  const error = socketError("not_found", "Chat missing")

  expect(error).toBeInstanceOf(Error)
  expect(error.message).toBe("not_found: Chat missing")
})
