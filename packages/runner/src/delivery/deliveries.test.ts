import { afterEach, beforeEach, expect, test } from "bun:test"
import { rejects } from "node:assert/strict"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { fileDeliveryLog } from "./deliveries"

let root: string
let path: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "vex-deliveries-"))
  path = join(root, ".deliveries.json")
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

test("concurrent marks survive a restart with their original IDs", async () => {
  const log = fileDeliveryLog(path)
  const ids = Array.from({ length: 16 }, (_, n) => `2:${n}:client:${n}`)
  const results = await Promise.allSettled(ids.map((id) => log.markPrompted(id)))

  expect(results.every((result) => result.status === "fulfilled")).toBe(true)

  const reopened = fileDeliveryLog(path)

  for (const id of ids) expect(await reopened.prompted(id)).toBe(true)
})

for (const text of ['["old"', '["old",42]']) {
  test(`invalid ledger ${text} blocks checks and marks until repaired`, async () => {
    const log = fileDeliveryLog(path)

    await writeFile(path, text)
    await rejects(log.prompted("new"))
    await rejects(log.markPrompted("new"))
    expect(await readFile(path, "utf8")).toBe(text)

    await writeFile(path, '["old"]')
    await log.markPrompted("new")
    expect(await readFile(path, "utf8")).toBe('["old","new"]')
  })
}

test("only a missing ledger starts empty; other read failures block delivery", async () => {
  const log = fileDeliveryLog(path)

  expect(await log.prompted("new")).toBe(false)
  await mkdir(path)
  await rejects(log.prompted("new"))
  await rejects(log.markPrompted("new"))
})
