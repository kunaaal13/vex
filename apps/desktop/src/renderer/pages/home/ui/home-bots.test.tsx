import { afterEach, expect, test } from "bun:test"

import { cleanup } from "@testing-library/react"
import { lookOf } from "@vex/core/bots/avatars"
import type { Bot } from "@vex/core/bots/schema"
import type { InboxItem } from "@vex/core/inbox/schema"

import { renderPage } from "@/tests/app-harness"

import { homeBots } from "../model/home-bots"
import { BotShortcuts } from "./home-page"

afterEach(cleanup)

const NO_BOTS: Bot[] = []
const NO_INBOX: InboxItem[] = []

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

function item(botId: number, at: number): InboxItem {
  return { kind: "unread", botId, threadId: 1, threadTitle: "Chat", text: "", at }
}

test("Home orders all visible bots by pins and current Inbox activity", () => {
  const bots = [bot(1), bot(2), bot(3), bot(4), bot(5, { pinned: true }), bot(6), bot(7), bot(8)]
  const result = homeBots(
    [...bots, bot(9, { hidden: true }), bot(10, { kind: "vector" })],
    [item(3, 100), item(6, 200)],
  )

  expect(homeBots([], [])).toEqual([])
  expect(result.map((entry) => entry.id)).toEqual([5, 6, 3, 1, 2, 4, 7, 8])
})

test("no bot shortcut block is shown when there are no bots", async () => {
  const view = await renderPage(() => <BotShortcuts bots={NO_BOTS} inbox={NO_INBOX} />)

  expect(view.queryByRole("navigation", { name: "Your bots" })).toBeNull()
  expect(view.container.innerHTML).toBe("")
})

test("Home displays only three shortcuts while retaining the full ordered roster", async () => {
  const bots = Array.from({ length: 8 }, (_, index) => bot(index + 1))
  const ordered = homeBots(bots, NO_INBOX)
  const view = await renderPage(() => <BotShortcuts bots={ordered} inbox={NO_INBOX} />)

  expect(ordered).toHaveLength(8)
  expect(view.getByRole("link", { name: "Bot 1" })).toBeTruthy()
  expect(view.getAllByRole("link")).toHaveLength(3)
  expect(view.queryByText("More bots and templates")).toBeNull()
})
