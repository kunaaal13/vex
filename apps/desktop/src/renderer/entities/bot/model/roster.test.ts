import { expect, test } from "bun:test"

import { lookOf } from "@vex/core/protocol/bot-avatars"
import type { Bot } from "@vex/core/protocol/hub-socket"

import { applyRosterPatch, botRoster, jumpIndex, jumpOrder, sectionNames } from "./roster"

/** A plain bot created at `id` seconds, with the given roster fields. */
function bot(id: number, fields: Partial<Bot> = {}): Bot {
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
    kind: "bot",
    backgroundModel: null,
    backgroundMcp: true,
    pinned: false,
    hidden: false,
    muted: false,
    paused: false,
    section: null,
    fallbacks: [],
    ...fields,
  }
}

const ids = (bots: readonly Bot[]) => bots.map((item) => item.id)

test("botRoster puts pinned first, then the main list, sections by name, hidden last", () => {
  const roster = botRoster([
    bot(5, { section: "work" }),
    bot(1),
    bot(2, { pinned: true, section: "Work" }),
    bot(3, { hidden: true, pinned: true }),
    bot(4, { section: "Personal" }),
    bot(6),
    bot(7, { kind: "vector" }),
  ])

  expect(ids(roster.pinned)).toEqual([2])
  expect(ids(roster.main)).toEqual([1, 6])
  expect(roster.sections.map((section) => [section.name, ids(section.bots)])).toEqual([
    ["Personal", [4]],
    ["work", [5]],
  ])
  expect(ids(roster.hidden)).toEqual([3])
})

test("botRoster keeps the oldest first within a group", () => {
  expect(ids(botRoster([bot(3), bot(1), bot(2)]).main)).toEqual([1, 2, 3])
})

test("sectionNames lists every section in use, Vector excluded", () => {
  const bots = [
    bot(1, { section: "Work" }),
    bot(2, { section: "Home", hidden: true }),
    bot(3, { section: "Work" }),
    bot(4, { kind: "vector", section: "Nope" }),
  ]

  expect(sectionNames(bots)).toEqual(["Home", "Work"])
})

test("jumpOrder follows the sidebar and skips folded sections and hidden bots", () => {
  const roster = botRoster([
    bot(1),
    bot(2, { pinned: true }),
    bot(3, { section: "A" }),
    bot(4, { section: "B" }),
    bot(5, { hidden: true }),
  ])

  expect(ids(jumpOrder(roster, new Set()))).toEqual([2, 1, 3, 4])
  expect(ids(jumpOrder(roster, new Set(["A"])))).toEqual([2, 1, 4])
})

test("jumpIndex maps 1…9 to 0…8 and nothing else", () => {
  expect(jumpIndex("1")).toBe(0)
  expect(jumpIndex("9")).toBe(8)
  expect(jumpIndex("0")).toBeNull()
  expect(jumpIndex("a")).toBeNull()
})

test("applyRosterPatch changes only the fields given; null clears the section", () => {
  const before = bot(1, { section: "Work", muted: true })

  expect(applyRosterPatch(before, { botId: 1, pinned: true })).toEqual({ ...before, pinned: true })
  expect(applyRosterPatch(before, { botId: 1, section: null }).section).toBeNull()
  expect(applyRosterPatch(before, { botId: 1, name: "Ada" }).name).toBe("Ada")
})
