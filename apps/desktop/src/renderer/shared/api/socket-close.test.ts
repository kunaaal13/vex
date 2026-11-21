import { expect, test } from "bun:test"

import { closeKind } from "./socket-close"

const close = (code: number, reason = "") => new window.CloseEvent("close", { code, reason })

test("a socket that drops reconnects; a terminal close says why it will not", () => {
  expect(closeKind(close(1006))).toBe("lost")
  expect(closeKind(close(1008, "Account disabled"))).toBe("disabled")
  expect(closeKind(close(4001))).toBe("ended")
  expect(closeKind(new window.Event("close"))).toBe("lost")
})
