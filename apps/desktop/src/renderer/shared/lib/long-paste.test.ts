import { expect, test } from "bun:test"

import { isLongPaste, LONG_PASTE_BYTES, pastedFileName } from "./long-paste"

test("pastes of 32 KB or more become files, counted in UTF-8 bytes", () => {
  expect(isLongPaste("a".repeat(LONG_PASTE_BYTES - 1))).toBe(false)
  expect(isLongPaste("a".repeat(LONG_PASTE_BYTES))).toBe(true)
  // Three bytes each in UTF-8: 11,000 of them pass 32 KB although the string is shorter.
  expect(isLongPaste("€".repeat(11_000))).toBe(true)
  expect(isLongPaste("€".repeat(10_000))).toBe(false)
})

test("the file is named after the local time of the paste", () => {
  expect(pastedFileName(new Date(2026, 10, 4, 9, 5))).toBe("pasted-20261104-0905.txt")
})
