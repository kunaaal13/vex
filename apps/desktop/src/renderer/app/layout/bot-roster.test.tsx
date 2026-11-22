import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent } from "@testing-library/react"
import { lookOf } from "@vex/core/bots/avatars"
import type { Bot } from "@vex/core/bots/schema"
import type { InboxItem } from "@vex/core/inbox/schema"

import { SidebarProvider } from "@/shared/ui/sidebar"
import { renderPage } from "@/tests/app-harness"

import { BotRow } from "./bot-roster"

afterEach(cleanup)

const BOT: Bot = {
  id: 1,
  name: "Research assistant with a long name",
  role: "",
  avatar: lookOf("blue-rectangle"),
  engineId: "workers-ai",
  model: "m",
  createdAt: 1,
  mcpServerIds: [],
  toolsOff: [],
  skillIds: [],
  runnerId: null,
  runsOnly: false,
  starterPrompts: [],
  kind: "bot",
  backgroundModel: null,
  backgroundMcp: true,
  pinned: true,
  hidden: false,
  muted: true,
  paused: true,
  section: null,
  fallbacks: [],
}

const ACTIONS = {
  sections: [],
  update: () => {},
  rename: () => {},
  newSection: () => {},
  remove: () => {},
}

for (const [kind, label] of [
  ["limit", "Waiting on you"],
  ["working", "Working"],
  ["unread", "New reply"],
  ["failed", "Reply failed"],
] as const) {
  test(`${label} sits inline at the end of the bot row, alongside existing markers`, async () => {
    const inbox: InboxItem[] = [
      { kind, botId: BOT.id, threadId: 1, threadTitle: "Research", text: "", at: 1 },
    ]
    const view = await renderPage(() => (
      <SidebarProvider>
        <BotRow bot={BOT} inbox={inbox} actions={ACTIONS} />
      </SidebarProvider>
    ))
    const row = view.getByRole("link", { name: `${BOT.name}, ${label}` })
    const status = view.getByTitle(label)
    const indicators = row.lastElementChild

    expect(status.parentElement === indicators).toBe(true)
    expect(row.firstElementChild?.contains(status)).toBe(false)
    expect(status.className.split(" ")).toContain("inline-flex")
    expect(status.className.split(" ")).not.toContain("absolute")
    expect(status.className).not.toContain("ring-")
    expect(status.className).not.toContain("bg-")
    expect(status.querySelector("svg")?.classList.contains("size-3.5")).toBe(true)
    expect(status.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
    expect(indicators?.className).toContain("ms-auto")
    expect(indicators?.className).toContain("shrink-0")
    expect(indicators?.querySelector('[aria-label="Paused"]')).not.toBeNull()
    expect(indicators?.querySelector('[aria-label="Notifications muted"]')).not.toBeNull()
    expect(indicators?.querySelector('[aria-label="Pinned"]')).not.toBeNull()
    expect(row.querySelector(".truncate")?.className).toContain("min-w-0")

    fireEvent.contextMenu(row)

    expect(await view.findByRole("menuitem", { name: "Open chat" })).toBeTruthy()
  })
}
