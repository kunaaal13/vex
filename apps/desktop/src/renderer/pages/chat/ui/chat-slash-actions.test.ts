import { expect, test } from "bun:test"

import { lookOf } from "@vex/core/bots/avatars"
import type { Bot } from "@vex/core/bots/schema"

import { type ChatSlashInput, chatSlashActions } from "./chat-slash-actions"

const BOT: Bot = {
  id: 1,
  name: "Muse",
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
  pinned: false,
  hidden: false,
  muted: false,
  paused: false,
  section: null,
  fallbacks: [],
}

const noop = () => undefined

function input(fields: Partial<ChatSlashInput>): ChatSlashInput {
  return {
    bot: BOT,
    attach: { reason: null, hint: null },
    changesIn: null,
    canAskGuest: false,
    canFork: false,
    startChat: noop,
    openPicker: noop,
    reviewChanges: noop,
    askGuest: noop,
    openSideChat: noop,
    openSettings: noop,
    ...fields,
  }
}

test("a chat lists only the actions it can take", () => {
  const bare = chatSlashActions(input({ attach: { reason: "No files", hint: null } }))
  const full = chatSlashActions(input({ changesIn: "Home", canAskGuest: true, canFork: true }))

  expect(bare.map((action) => action.id)).toEqual(["new-chat", "settings"])
  expect(full.map((action) => action.id)).toEqual([
    "new-chat",
    "attach",
    "changes",
    "second-opinion",
    "side-chat",
    "settings",
  ])
})

test("a second opinion asks the question typed when it runs, not when the list was built", () => {
  const asked: string[] = []
  const actions = chatSlashActions(input({ canAskGuest: true, askGuest: (q) => asked.push(q) }))

  actions.find((action) => action.id === "second-opinion")?.run("Is this schema right?")
  expect(asked).toEqual(["Is this schema right?"])
})
