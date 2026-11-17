import { expect, test } from "bun:test"

import { parseReport } from "./report"

test("stored reports normalize valid data and tolerate malformed or invalid JSON", () => {
  expect(parseReport('{"outcome":"progress","note":" Moving "}')).toEqual({
    outcome: "progress",
    note: "Moving",
    evidence: "",
  })
  expect(parseReport(null)).toBeNull()
  expect(parseReport("")).toBeNull()
  expect(parseReport("{")).toBeNull()
  expect(parseReport("{}")).toBeNull()
  expect(parseReport('{"outcome":"wrong","note":"Moving"}')).toBeNull()
})
