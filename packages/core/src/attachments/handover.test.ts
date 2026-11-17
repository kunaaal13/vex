import { describe, expect, test } from "bun:test"

import type { AttachmentRef } from "@vex/core/protocol/attachments"

import { HANDOVER_BYTES_MAX, pickHandoverFiles } from "./handover"

const ref = (id: string, name: string, size = 10): AttachmentRef => ({
  id,
  name,
  mime: "text/csv",
  size,
})

describe("handing files to another bot", () => {
  test("picks by name or path, any case; the newest copy of a name wins", () => {
    const available = [ref("a", "report.csv"), ref("b", "notes.md"), ref("c", "report.csv")]

    expect(pickHandoverFiles(available, ["REPORT.csv", "attachments/12/notes.md"])).toEqual({
      files: [available[2], available[1]].filter((file) => file !== undefined),
    })
  })

  test("an unknown name lists the chat's files and says how to share one", () => {
    const result = pickHandoverFiles([ref("a", "report.csv")], ["/tmp/out.csv"])

    expect(result).toEqual({ error: expect.stringContaining("Files here: report.csv") })
    expect(pickHandoverFiles([], ["x.csv"])).toEqual({
      error: expect.stringContaining("file_create"),
    })
  })

  test("refuses more than 5 MB in all", () => {
    const big = [ref("a", "a.csv", HANDOVER_BYTES_MAX), ref("b", "b.csv", 1)]

    expect(pickHandoverFiles(big, ["a.csv", "b.csv"])).toEqual({
      error: expect.stringContaining("at most"),
    })
  })
})
