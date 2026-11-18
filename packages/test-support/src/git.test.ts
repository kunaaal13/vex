import { afterAll, expect, test } from "bun:test"
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { gitSandbox } from "./git"

const sandbox = gitSandbox()
const elsewhere = gitSandbox()

afterAll(() => {
  sandbox.close()
  elsewhere.close()
})

test("a repository inside the sandbox commits with no identity of its own", async () => {
  const repo = await sandbox.repository("clean-")

  expect(await sandbox.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
  expect(await sandbox.exec(["git", "-C", repo, "status", "--porcelain"])).toBe("")
})

test("a command aimed at a repository outside the sandbox is refused and leaves it untouched", async () => {
  const repo = await elsewhere.repository("real-")
  const refused = sandbox.exec(["git", "-C", repo, "commit", "-qm", "b"]).then(
    () => "",
    (cause: unknown) => String(cause),
  )

  expect(await refused).toContain("outside the test sandbox")
  expect(await elsewhere.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
})

test("a symlink inside the sandbox that points outside it is refused", async () => {
  const repo = await elsewhere.repository("linked-")
  const link = join(sandbox.root, "link")

  symlinkSync(repo, link)

  const refused = sandbox.exec(["git", "-C", link, "commit", "-qm", "b"]).then(
    () => "",
    (cause: unknown) => String(cause),
  )

  expect(await refused).toContain("outside the test sandbox")
  expect(await elsewhere.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
})

test("an exported GIT_DIR reaches nothing inside the sandbox", async () => {
  const repo = await elsewhere.repository("exported-")
  const previous = process.env.GIT_DIR

  process.env.GIT_DIR = join(repo, ".git")

  const guarded = gitSandbox()

  try {
    const own = await guarded.repository("own-")

    expect(await guarded.exec(["git", "-C", own, "log", "--format=%s"])).toBe("a\n")
    expect(await elsewhere.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
  } finally {
    guarded.close()

    if (previous === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = previous
  }
})

test("a directory inside a repository but without one of its own is refused", async () => {
  const repo = await sandbox.repository("parent-")
  const nested = join(repo, "nested")

  mkdirSync(nested)
  writeFileSync(join(nested, "a.txt"), "a\n")

  const refused = sandbox.exec(["git", "-C", nested, "add", "."]).then(
    () => "",
    (cause: unknown) => String(cause),
  )

  expect(await refused).toContain(`resolves to the repository at ${repo}`)
  expect(await sandbox.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
})
