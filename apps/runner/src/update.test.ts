import { expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"

import { releaseId } from "./update"

const digest = "a".repeat(64)

test("a runner started from its release folder knows its release id", () => {
  expect(releaseId(join(homedir(), ".vex", "runner", digest, "main.js"))).toBe(digest)
})

test("a source checkout or a stray folder has no release id", () => {
  expect(releaseId(undefined)).toBeNull()
  expect(releaseId("/src/vex/apps/runner/src/main.ts")).toBeNull()
  expect(releaseId(join(homedir(), ".vex", "runner", "not-a-digest", "main.js"))).toBeNull()
  expect(releaseId(join("/tmp", digest, "main.js"))).toBeNull()
})
