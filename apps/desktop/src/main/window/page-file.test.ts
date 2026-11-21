import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { pageFile } from "./page-file"

const root = mkdtempSync(join(tmpdir(), "vex-page-file-"))
const pageDir = join(root, "renderer")

mkdirSync(join(pageDir, "assets"), { recursive: true })
writeFileSync(join(pageDir, "index.html"), "<!doctype html>")
writeFileSync(join(pageDir, "assets", "app file.js"), "")
writeFileSync(join(root, "secret.txt"), "no")

afterAll(() => rmSync(root, { recursive: true, force: true }))

test("pageFile serves the built page's own files", () => {
  expect(pageFile(pageDir, "/index.html")).toBe(join(pageDir, "index.html"))
  expect(pageFile(pageDir, "/assets/app%20file.js")).toBe(join(pageDir, "assets", "app file.js"))
})

test.each([
  "/../secret.txt",
  "/%2e%2e/secret.txt",
  "/..%2fsecret.txt",
  "/%E0%A4%A",
  "/missing.js",
  "/assets",
])("pageFile refuses %p", (pathname) => {
  expect(pageFile(pageDir, pathname)).toBeNull()
})
