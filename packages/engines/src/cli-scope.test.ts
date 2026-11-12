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

  test("anything else falls back to the exact title, and long scopes become a hash", () => {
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

    expect(long).toMatch(/^#[0-9a-f]{8}$/)
    expect(cliActionClass("switch_mode", "x".repeat(80)).length).toBeLessThanOrEqual(100)
  })
})
