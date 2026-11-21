import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { savedPairing } from "./config"

const home = mkdtempSync(join(tmpdir(), "vex-runner-config-"))
const file = join(home, "runner.json")

afterAll(() => rmSync(home, { recursive: true, force: true }))

/** Saves `contents` as the pairing under test. */
function save(contents: string): void {
  writeFileSync(file, contents)
}

const pairing = { url: "https://app.tryvex.cc", userId: "u", runnerId: "r", secret: "s", name: "M" }

test("savedPairing reads a valid pairing", () => {
  save(JSON.stringify(pairing))

  expect(savedPairing(file)).toEqual(pairing)
})

test.each([
  ["not JSON", "{"],
  ["a missing field", JSON.stringify({ ...pairing, secret: undefined })],
  ["a blank secret", JSON.stringify({ ...pairing, secret: " " })],
  ["credentials in the URL", JSON.stringify({ ...pairing, url: "https://a:b@app.tryvex.cc" })],
  ["plain http to another computer", JSON.stringify({ ...pairing, url: "http://vex.example" })],
])("savedPairing treats %s as unpaired", (_name, contents) => {
  save(contents)

  expect(savedPairing(file)).toBeNull()
})

test("savedPairing is null without a file", () => {
  expect(savedPairing(null)).toBeNull()
})
