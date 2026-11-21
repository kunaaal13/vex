import { afterAll, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { errorMessage } from "@vex/core/utils/errors"

import { writeAttachments, writeSkills } from "./workspace"

const root = mkdtempSync(join(tmpdir(), "vex-workspace-"))

afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A hub that serves each attachment id as that many bytes of `x`. */
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    const size = Number(new URL(request.url).pathname.split("/").at(-1)?.replace(/\D/g, ""))

    return new Response("x".repeat(size))
  },
})

afterAll(() => server.stop(true))

const config = {
  url: `http://127.0.0.1:${server.port}`,
  userId: "u",
  runnerId: "r",
  secret: "s",
  name: "test",
}

/** A fresh bot folder. */
const folder = () => mkdtempSync(join(root, "bot-"))

/** The attachment id the fake hub answers with `size` bytes. */
const idOf = (size: number) => `att_${size}`

test("an attachment is streamed into the bot's folder", async () => {
  const cwd = folder()

  await writeAttachments(
    config,
    cwd,
    [{ id: idOf(5), path: "attachments/1/a.txt" }],
    new AbortController().signal,
  )

  expect(readFileSync(join(cwd, "attachments", "1", "a.txt"), "utf8")).toBe("xxxxx")
})

test("an attachment past the byte limit is refused, and nothing is left behind", async () => {
  const cwd = folder()
  const failure = await writeAttachments(
    config,
    cwd,
    [{ id: idOf(2000), path: "attachments/1/big.bin" }],
    new AbortController().signal,
    1000,
  ).then(
    () => null,
    (cause) => errorMessage(cause, "unknown"),
  )

  expect(failure).toContain("larger than an attachment may be")
  expect(readdirSync(join(cwd, "attachments", "1"))).toEqual([])
})

test("an attachment path outside the folder is refused", async () => {
  const cwd = folder()
  const failure = await writeAttachments(
    config,
    cwd,
    [{ id: idOf(1), path: "../escape.txt" }],
    new AbortController().signal,
  ).then(
    () => null,
    (cause) => errorMessage(cause, "unknown"),
  )

  expect(failure).toContain("outside the bot's folder")
  expect(existsSync(join(root, "escape.txt"))).toBe(false)
})

test("writeSkills writes each skill and skips files that would leave its folder", () => {
  const cwd = folder()

  writeSkills("claude-code", cwd, [
    {
      name: "notes",
      markdown: "# Notes",
      files: [
        { path: "ref/a.md", content: "a" },
        { path: "../../escape.md", content: "no" },
        { path: "C:\\evil.md", content: "no" },
      ],
    },
  ])

  const skill = join(cwd, ".claude", "skills", "notes")

  expect(readFileSync(join(skill, "SKILL.md"), "utf8")).toBe("# Notes")
  expect(readFileSync(join(skill, "ref", "a.md"), "utf8")).toBe("a")
  expect(existsSync(join(cwd, ".claude", "escape.md"))).toBe(false)
  expect(readdirSync(skill).toSorted()).toEqual(["SKILL.md", "ref"])
})
