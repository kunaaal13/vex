import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { checksumMismatches, macSigning } from "./release-checks"

const dir = mkdtempSync(join(tmpdir(), "vex-release-checks-"))

afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** SHA-256 of "hello\n". */
const HELLO = "5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03"

test("the committed Windows helpers match their checksums", () => {
  expect(checksumMismatches(join(import.meta.dir, "..", "build", "windows"))).toEqual([])
})

test("a changed or missing helper is reported", () => {
  writeFileSync(join(dir, "good.exe"), "hello\n")
  writeFileSync(join(dir, "bad.exe"), "tampered\n")
  writeFileSync(
    join(dir, "SHA256SUMS"),
    `${HELLO}  good.exe\n${HELLO}  bad.exe\n${HELLO}  gone.exe\n`,
  )

  expect(checksumMismatches(dir)).toEqual(["bad.exe", "gone.exe"])
})

test("an empty sums file is refused", () => {
  const empty = mkdtempSync(join(dir, "empty-"))

  writeFileSync(join(empty, "SHA256SUMS"), "\n")

  expect(() => checksumMismatches(empty)).toThrow("lists no files")
})

test("publishing needs a real signing identity; a local build signs ad hoc", () => {
  expect(macSigning({ CSC_NAME: "Developer ID" }, true)).toBe("identity")
  expect(macSigning({ CSC_LINK: "cert.p12" }, false)).toBe("identity")
  expect(macSigning({}, false)).toBe("ad-hoc")
  expect(macSigning({}, true)).toBe("refused")
})
