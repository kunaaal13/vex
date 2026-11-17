import { expect, test } from "bun:test"

import type { RunnerSummary } from "@vex/core/protocol/runner"

import { runnerChoices, runnerNote } from "./runner-choices"

const runner = (id: string, name: string, online = true): RunnerSummary => ({
  id,
  name,
  engines: ["codex"],
  online,
  version: "1.0.0",
  outdated: false,
  capabilities: ["projects"],
  lastSeenAt: 1,
  createdAt: 1,
})

test("this computer comes first, then the others by name", () => {
  const list = [runner("a", "Studio"), runner("b", "Attic"), runner("c", "Laptop")]

  expect(runnerChoices(list, "c").map((choice) => choice.id)).toEqual(["c", "b", "a"])
  expect(runnerChoices(list, null).map((choice) => choice.id)).toEqual(["b", "c", "a"])
})

test("a computer's note says where it is and whether it can run", () => {
  const [here] = runnerChoices([runner("a", "Studio")], "a")
  const [away] = runnerChoices([runner("b", "Attic", false)], null)
  const [old] = runnerChoices([{ ...runner("c", "Old"), outdated: true }], null)

  expect(here && runnerNote(here)).toBe("This computer · online")
  expect(away && runnerNote(away)).toBe("offline")
  expect(old && runnerNote(old)).toBe("needs an update")
})
