import { expect, test } from "bun:test"

import { cliTurnKey } from "./delivery"

test("CLI turn keys distinguish the same turn id across bots", () => {
  expect(cliTurnKey(12, 3)).toBe("12:3")
  expect(cliTurnKey(1, 23)).toBe("1:23")
  expect(cliTurnKey(13, 3)).toBe("13:3")
})
