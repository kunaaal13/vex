import { expect, test } from "bun:test"

import { lookOf } from "@vex/core/bots/avatars"
import type { Bot } from "@vex/core/bots/schema"

import { homeStart } from "./home-start"

function bot(id: number, kind: Bot["kind"] = "bot"): Bot {
  return {
    id,
    name: `Bot ${id}`,
    role: "",
    avatar: lookOf("blue-rectangle"),
    engineId: "workers-ai",
    model: "m",
    createdAt: id * 1000,
    mcpServerIds: [],
    toolsOff: [],
    skillIds: [],
    runnerId: null,
    runsOnly: false,
    starterPrompts: [],
    kind,
    backgroundModel: null,
    backgroundMcp: true,
    pinned: false,
    hidden: false,
    muted: false,
    paused: false,
    section: null,
    fallbacks: [],
  }
}

test("an empty list that loaded invites the first bot", () => {
  expect(homeStart([], false)).toEqual({ kind: "first-bot" })
})

test("a list that has not answered is loading, and a read that failed is a failure", () => {
  expect(homeStart(undefined, false)).toEqual({ kind: "loading" })
  expect(homeStart(undefined, true)).toEqual({ kind: "failed" })
})

test("a failed read is never shown as an invitation, but a cached Vector keeps the composer", () => {
  expect(homeStart([], true)).toEqual({ kind: "failed" })
  expect(homeStart([bot(1)], true)).toEqual({ kind: "failed" })

  const vector = bot(2, "vector")

  expect(homeStart([vector], true)).toEqual({ kind: "composer", vector })
})

test("bots without a setup bot say so instead of claiming the account is empty", () => {
  expect(homeStart([bot(1), bot(2)], false)).toEqual({ kind: "no-vector" })
})

test("a setup bot takes the start area", () => {
  const vector = bot(1, "vector")

  expect(homeStart([vector, bot(2)], false)).toEqual({ kind: "composer", vector })
})
