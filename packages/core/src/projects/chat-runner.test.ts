import { expect, test } from "bun:test"

import {
  chatRunnerFor,
  chatRunnerId,
  parseRunsOn,
  runsOnColumn,
  withChatRunner,
} from "./chat-runner"

test("a chat's choice round-trips through its column", () => {
  expect(runsOnColumn(null)).toBeNull()
  expect(runsOnColumn({ kind: "cloud" })).toBe("cloud")
  expect(runsOnColumn({ kind: "runner", runnerId: "abc" })).toBe("runner:abc")

  expect(parseRunsOn(null)).toBeNull()
  expect(parseRunsOn("cloud")).toEqual({ kind: "cloud" })
  expect(parseRunsOn("runner:abc")).toEqual({ kind: "runner", runnerId: "abc" })
})

test("a column value it does not know reads as the bot's own place", () => {
  expect(parseRunsOn("runner:")).toBeNull()
  expect(parseRunsOn("moon")).toBeNull()
})

test("a chat runs where it says, else where its bot runs", () => {
  expect(chatRunnerId(null, "r1")).toBe("r1")
  expect(chatRunnerId(null, null)).toBeNull()
  expect(chatRunnerId({ kind: "cloud" }, "r1")).toBeNull()
  expect(chatRunnerId({ kind: "runner", runnerId: "r2" }, null)).toBe("r2")
})

test("picking where the bot runs anyway stores nothing", () => {
  expect(chatRunnerFor("r1", "r1")).toBeNull()
  expect(chatRunnerFor(null, null)).toBeNull()
  expect(chatRunnerFor(null, "r1")).toEqual({ kind: "cloud" })
  expect(chatRunnerFor("r2", "r1")).toEqual({ kind: "runner", runnerId: "r2" })
})

test("the bot as a chat runs it keeps everything but its runner", () => {
  const bot = { id: 3, engineId: "codex", runnerId: "r1" }

  expect(withChatRunner(bot, { kind: "runner", runnerId: "r2" })).toEqual({
    ...bot,
    runnerId: "r2",
  })
  expect(withChatRunner(bot, null)).toEqual(bot)
})
