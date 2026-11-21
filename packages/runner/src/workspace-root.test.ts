import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { defaultWorkspaceRoot } from "./workspace-root"

const homes = mkdtempSync(join(tmpdir(), "vex-workspace-root-"))

afterAll(() => rmSync(homes, { recursive: true, force: true }))

/** A fresh home folder holding `folders`. */
function home(...folders: string[]): string {
  const dir = mkdtempSync(join(homes, "home-"))

  for (const folder of folders) mkdirSync(join(dir, folder))

  return dir
}

test("a new computer works in vex-workspace", () => {
  const dir = home()

  expect(defaultWorkspaceRoot(dir)).toBe(join(dir, "vex-workspace"))
})

test("the pre-rename folder is kept when it is the only one", () => {
  const dir = home("kriyabot-workspace")

  expect(defaultWorkspaceRoot(dir)).toBe(join(dir, "kriyabot-workspace"))
})

test("vex-workspace wins once it exists", () => {
  const dir = home("kriyabot-workspace", "vex-workspace")

  expect(defaultWorkspaceRoot(dir)).toBe(join(dir, "vex-workspace"))
})
