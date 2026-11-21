import { expect, test } from "bun:test"

import { cutText } from "./cut-text"

test("text within the limit is unchanged and longer text says how much was cut", () => {
  expect(cutText("short", 10)).toBe("short")
  expect(cutText("abcdefghij", 4)).toBe("abcd\n… [6 more characters cut]")
})
