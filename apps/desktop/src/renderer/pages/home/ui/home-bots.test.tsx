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

test("Home rows lead with conversation titles and target their exact threads", async () => {
  const bots = [bot(1, { role: "Plans trips" }), bot(2), bot(3)]
  const inbox: InboxItem[] = [
    {
      ...item(1, 100),
      kind: "working",
      threadId: 7,
      threadTitle: "Plan the trip",
      text: "Checking flights",
    },
    { ...item(2, 200), kind: "limit" },
    item(3, 300),
  ]
  const view = await renderPage(() => <BotShortcuts bots={bots} inbox={inbox} />)

  expect(view.getByRole("heading", { name: "Jump back in" })).toBeTruthy()
  expect(view.getByRole("list")).toBeTruthy()
  expect(view.getAllByRole("listitem")).toHaveLength(3)
  const first = view.getByRole("link", {
    name: /Plan the trip Bot 1 · Checking flights .* Working/,
  })

  expect(first.getAttribute("href")).toBe("/bots/1?thread=7")
  expect(first.querySelector("time")?.getAttribute("datetime")).toBe(new Date(100).toISOString())
  expect(view.queryByText("Plans trips")).toBeNull()
  expect(view.getByRole("link", { name: /Chat Bot 2 .* Needs you/ }).getAttribute("href")).toBe(
    "/bots/2?thread=1",
  )
  expect(view.getByRole("link", { name: /Chat Bot 3 .* New reply/ }).getAttribute("href")).toBe(
    "/bots/3?thread=1",
  )
})

test("Home rows distinguish failed replies and paused bots without inventing idle activity", async () => {
  const bots = [bot(1), bot(2, { paused: true }), bot(3)]
  const inbox: InboxItem[] = [{ ...item(1, 100), kind: "failed" }]
  const view = await renderPage(() => <BotShortcuts bots={bots} inbox={inbox} />)

  expect(view.getByRole("link", { name: /Chat Bot 1 .* Reply failed/ })).toBeTruthy()
  expect(view.getByRole("link", { name: "Bot 2 Paused" })).toBeTruthy()
  const fallback = view.getByRole("link", { name: "Bot 3" })

  expect(fallback.getAttribute("href")).toBe("/bots/3")
  expect(fallback.querySelector("time")).toBeNull()
})

test("Home prioritizes attention over working and unread labels", async () => {
  const bots = [bot(1)]
  const inbox: InboxItem[] = [
    item(1, 100),
    { ...item(1, 200), kind: "working" },
    { ...item(1, 300), kind: "limit" },
  ]
  const view = await renderPage(() => <BotShortcuts bots={bots} inbox={inbox} />)

  expect(view.getByRole("link", { name: /Chat Bot 1 .* Needs you/ })).toBeTruthy()
  expect(view.queryByText("Working")).toBeNull()
  expect(view.queryByText("New reply")).toBeNull()
})

test("failure preview, label and destination come from the same conversation", async () => {
  const bots = [bot(1)]
  const inbox: InboxItem[] = [
    { ...item(1, 300), threadId: 12, threadTitle: "Successful chat", text: "All done" },
    {
      ...item(1, 100),
      kind: "failed",
      threadId: 8,
      threadTitle: "Deploy",
      text: "Connection refused",
    },
  ]
  const view = await renderPage(() => <BotShortcuts bots={bots} inbox={inbox} />)
  const row = view.getByRole("link", { name: /Deploy Bot 1 · Connection refused .* Reply failed/ })

  expect(row.getAttribute("href")).toBe("/bots/1?thread=8")
  expect(view.queryByText("All done")).toBeNull()
  expect(row.querySelector("time")?.getAttribute("datetime")).toBe(new Date(100).toISOString())
})

test("Jump back in uses a separate opaque bordered card per shortcut", async () => {
  const view = await renderPage(() => <BotShortcuts bots={[bot(1), bot(2)]} inbox={NO_INBOX} />)
  const list = view.getByRole("list")

  expect(list.classList.contains("gap-3")).toBe(true)
  const cards = view.getAllByRole("link").map((link) => link.closest(".rounded-xl"))

  expect(cards[0]).not.toBeNull()
  expect(cards[1]).not.toBeNull()
  expect(cards[0] === cards[1]).toBe(false)

  for (const card of cards) {
    expect(card?.classList.contains("bg-card")).toBe(true)
    expect(card?.classList.contains("border")).toBe(true)
    expect(card?.parentElement?.tagName).toBe("LI")
  }
})
