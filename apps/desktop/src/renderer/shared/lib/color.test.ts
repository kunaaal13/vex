import { expect, test } from "bun:test"

import { hexToHsv, hsvToHex } from "./color"

test("hex and HSV round-trip", () => {
  for (const hex of ["#000000", "#ffffff", "#c74614", "#0485f7", "#88c0d0", "#7fd962"]) {
    expect(hsvToHex(hexToHsv(hex))).toBe(hex)
  }
})

test("pure hues land on their angle", () => {
  expect(hexToHsv("#ff0000")).toEqual({ h: 0, s: 1, v: 1 })
  expect(hexToHsv("#00ff00").h).toBe(120)
  expect(hexToHsv("#0000ff").h).toBe(240)
})
