import { describe, expect, test } from "bun:test"

import { RunnerTurn } from "./runner"

const turn = {
  engineId: "codex",
  folder: "bot-42",
  model: "gpt",
  text: "hi",
  persona: "",
  transcript: "",
  resumeCursor: null,
  mcpServers: [],
}

describe("RunnerTurn.folder", () => {
  test("takes one plain folder name", () => {
    expect(RunnerTurn.safeParse(turn).success).toBe(true)
  })

  test.each(["../escape", "a/b", "/etc", "..", "", "bot 1", "a\\b"])("refuses %p", (folder) => {
    expect(RunnerTurn.safeParse({ ...turn, folder }).success).toBe(false)
  })
})
