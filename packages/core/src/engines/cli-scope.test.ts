import { describe, expect, test } from "bun:test"

import { cliActionClass, cliScope } from "./cli-scope"

const cwd = "/workspace/bot-3"

describe("cliScope", () => {
  test("a command is scoped to exactly that command", () => {
    const scope = cliScope({
      kind: "execute",
      title: "Run tests",
      rawInput: { command: "npm   test" },
      location: null,
      cwd,
    })

    expect(scope).toBe("npm test")
    expect(cliActionClass("execute", scope)).toBe("cli:execute:npm test")
  })

  test("an argv command is joined", () => {
    expect(
      cliScope({
        kind: "execute",
        title: "x",
        rawInput: { command: ["git", "status"] },
        location: null,
        cwd,
      }),
    ).toBe("git status")
  })

  test("an edit is scoped to its file, relative to the bot's folder", () => {
    expect(
      cliScope({ kind: "edit", title: "Edit", rawInput: {}, location: `${cwd}/src/app.ts`, cwd }),
    ).toBe("src/app.ts")
    expect(
      cliScope({
        kind: "edit",
        title: "Edit",
        rawInput: { file_path: "/etc/hosts" },
        location: null,
        cwd,
      }),
    ).toBe("/etc/hosts")
  })

  test("anything else falls back to the exact title, and long scopes keep both ends and a hash", () => {
    expect(
      cliScope({ kind: "other", title: "Use a tool", rawInput: {}, location: null, cwd }),
    ).toBe("Use a tool")

    const long = cliScope({
      kind: "execute",
      title: "x",
      rawInput: { command: `echo ${"a".repeat(200)}` },
      location: null,
      cwd,
    })

    expect(long).toMatch(/^echo a+…a+#[0-9a-f]{8}$/)
    expect(long.length).toBeLessThanOrEqual(80)
    expect(cliActionClass("switch_mode", "x".repeat(80)).length).toBeLessThanOrEqual(100)
  })

  test("an edit that climbs out of the bot's folder is outside it, however it is spelled", () => {
    const edit = (path: string, root = cwd) =>
      cliScope({
        kind: "edit",
        title: "Edit",
        rawInput: { file_path: path },
        location: null,
        cwd: root,
      })

    expect(edit(`${cwd}/sub/../../../etc/cron.d/x`)).toBe("/etc/cron.d/x")
    expect(edit("sub/../../escape.txt")).toBe("/workspace/escape.txt")
    expect(edit(`${cwd}/./src/../src/app.ts`)).toBe("src/app.ts")
    expect(edit("C:\\Windows\\System32\\x.dll")).toBe("C:\\Windows\\System32\\x.dll")
    expect(edit("\\\\server\\share\\x")).toBe("\\\\server\\share\\x")
    expect(edit("C:\\Proj\\src\\a.ts", "c:\\proj")).toBe("src/a.ts")
    expect(edit("/etc/hosts", "")).toBe("/etc/hosts")
  })

  test("a read is scoped to its file, so the gate can tell where it reads", () => {
    expect(
      cliScope({
        kind: "read",
        title: "Read",
        rawInput: { file_path: "/etc/passwd" },
        location: null,
        cwd,
      }),
    ).toBe("/etc/passwd")
    expect(
      cliScope({ kind: "read", title: "Read", rawInput: {}, location: `${cwd}/README.md`, cwd }),
    ).toBe("README.md")
  })

  test("a long path keeps the start that says where it lives", () => {
    const deep = `src/${"nested/".repeat(20)}file.ts`
    const scope = cliScope({
      kind: "edit",
      title: "Edit",
      rawInput: {},
      location: `${cwd}/${deep}`,
      cwd,
    })

    expect(scope.startsWith("src/nested/")).toBe(true)
    expect(scope).toMatch(/file\.ts#[0-9a-f]{8}$/)
  })
})
