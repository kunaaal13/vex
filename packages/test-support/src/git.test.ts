import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"

import { GIT_TEST_TIMEOUT_MS, gitSandbox } from "./git"

const sandbox = gitSandbox()

setDefaultTimeout(GIT_TEST_TIMEOUT_MS)
const elsewhere = gitSandbox()

afterAll(() => {
  sandbox.close()
  elsewhere.close()
})

/** The error a refused command rejected with. */
async function refusal(pending: Promise<string>): Promise<string> {
  return pending.then(
    () => "",
    (cause: unknown) => String(cause),
  )
}

test("a repository inside the sandbox commits with no identity of its own", async () => {
  const repo = await sandbox.repository("clean-")

  expect(await sandbox.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
  expect(await sandbox.exec(["git", "-C", repo, "status", "--porcelain"])).toBe("")
})

test("a command aimed at a repository outside the sandbox is refused and leaves it untouched", async () => {
  const repo = await elsewhere.repository("real-")

  expect(await refusal(sandbox.exec(["git", "-C", repo, "commit", "-qm", "b"]))).toContain(
    "outside the test sandbox",
  )
  expect(await elsewhere.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
})

test("a symlink inside the sandbox that points outside it is refused", async () => {
  const repo = await elsewhere.repository("linked-")
  const link = join(sandbox.root, "link")

  symlinkSync(repo, link)

  expect(await refusal(sandbox.exec(["git", "-C", link, "commit", "-qm", "b"]))).toContain(
    "outside the test sandbox",
  )
  expect(await elsewhere.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
})

test("a .git file pointing at a repository outside the sandbox is refused", async () => {
  const repo = await elsewhere.repository("pointed-at-")
  const linked = sandbox.directory("gitfile-")

  writeFileSync(join(linked, ".git"), `gitdir: ${join(repo, ".git")}\n`)
  writeFileSync(join(linked, "a.txt"), "a\n")

  expect(await refusal(sandbox.exec(["git", "-C", linked, "commit", "-qm", "b"]))).toContain(
    "outside the test sandbox",
  )
  expect(await elsewhere.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
})

test("a write with no repository of its own is refused before git runs", async () => {
  const none = sandbox.directory("empty-")

  expect(await refusal(sandbox.exec(["git", "-C", none, "commit", "-qm", "b"]))).toContain(
    "has no repository of its own",
  )
  expect(
    await refusal(sandbox.exec(["git", `--git-dir=${join(none, ".git")}`, "commit", "-qm", "b"])),
  ).toContain("has no repository of its own")
})

test("a directory inside a repository but without one of its own is refused", async () => {
  const repo = await sandbox.repository("parent-")
  const nested = join(repo, "nested")

  mkdirSync(nested)
  writeFileSync(join(nested, "a.txt"), "a\n")

  expect(await refusal(sandbox.exec(["git", "-C", nested, "add", "."]))).toContain(
    `resolves to the repository at ${repo}`,
  )
  expect(await sandbox.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
})

test("an exported git environment reaches neither the repository nor the author", async () => {
  const repo = await elsewhere.repository("exported-")
  const previous = process.env.GIT_DIR
  const injected = {
    GIT_DIR: join(repo, ".git"),
    GIT_AUTHOR_NAME: "Injected",
    GIT_COMMITTER_NAME: "Injected",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "user.name",
    GIT_CONFIG_VALUE_0: "Injected",
    GIT_CONFIG_PARAMETERS: "'user.name=Injected'",
  }

  Object.assign(process.env, injected)

  const guarded = gitSandbox()

  try {
    const own = await guarded.repository("own-")

    expect(await guarded.exec(["git", "-C", own, "log", "--format=%an"])).toBe("Vex Test\n")
    expect(await elsewhere.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("a\n")
  } finally {
    guarded.close()

    for (const name of Object.keys(injected)) {
      if (previous !== undefined && name === "GIT_DIR") process.env.GIT_DIR = previous
      else delete process.env[name]
    }
  }
})

test("a relative -C resolves against the sandbox root, as git does", async () => {
  const repo = await sandbox.repository("relative-")

  await sandbox.exec(["git", "-C", basename(repo), "commit", "--allow-empty", "-qm", "b"])

  expect(await sandbox.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("b\na\n")
})

test("a message that looks like a path is not refused", async () => {
  const repo = await sandbox.repository("message-")

  await sandbox.exec(["git", "-C", repo, "commit", "--allow-empty", "-qm", "/tmp/not/a/path"])

  expect(await sandbox.exec(["git", "-C", repo, "log", "--format=%s"])).toBe("/tmp/not/a/path\na\n")
})
