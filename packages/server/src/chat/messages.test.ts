import { afterEach, expect, test } from "bun:test"

import type { EventRecord, LogEvent } from "@vex/core/chat/events"
import { type ChatMessage, reduce } from "@vex/core/chat/messages"
import { appendEvent } from "@vex/server/chat/event-store"
import { threadMessages } from "@vex/server/chat/history-store"
import { createThread, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { resumeCursorOf, setResumeCursor } from "@vex/server/engines/session-store"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** One turn steered mid-reply: question, part of a reply, the steer, the rest of the reply. */
const STEERED: LogEvent[] = [
  { type: "user_msg", text: "Summarise the logs", clientId: "c1" },
  { type: "text", delta: "Reading all of them" },
  { type: "user_msg", text: "Only errors, please", clientId: "c2" },
  { type: "text", delta: "Two errors" },
  { type: "done" },
]

const EXPECTED: Pick<ChatMessage, "role" | "text" | "status">[] = [
  { role: "user", text: "Summarise the logs", status: "done" },
  { role: "assistant", text: "Reading all of them", status: "done" },
  { role: "user", text: "Only errors, please", status: "done" },
  { role: "assistant", text: "Two errors", status: "done" },
]

const bubbles = (messages: readonly ChatMessage[]) =>
  messages.map(({ role, text, status }) => ({ role, text, status }))

test("a message steered into a running turn ends the reply before it, in memory", () => {
  const records: EventRecord[] = STEERED.map((event, index) => ({
    seq: index + 1,
    threadId: 1,
    turnId: 1,
    at: index,
    event,
  }))

  expect(bubbles(records.reduce<readonly ChatMessage[]>(reduce, []))).toEqual(EXPECTED)
})

test("…and in the stored projection", () => {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 0)
  const turnId = startTurn(storage, threadId, 0)

  for (const [at, event] of STEERED.entries()) appendEvent(storage, { threadId, turnId, event, at })

  expect(bubbles(threadMessages(storage, threadId))).toEqual(EXPECTED)
})

test("a switch to a fallback engine ends the failed engine's reply, so the next one starts fresh", () => {
  const events: LogEvent[] = [
    { type: "user_msg", text: "Plan my week", clientId: "c1" },
    { type: "text", delta: "Claude AI usage limit reached|1800000000" },
    {
      type: "engine_switch",
      from: { engineId: "claude-code", model: "default", label: "Claude Code" },
      to: { engineId: "codex", model: "default", label: "Codex" },
      reason: "limit",
    },
    { type: "text", delta: "Here is your week" },
    { type: "done" },
  ]

  const records: EventRecord[] = events.map((event, index) => ({
    seq: index + 1,
    threadId: 1,
    turnId: 1,
    at: index,
    event,
  }))

  expect(bubbles(records.reduce<readonly ChatMessage[]>(reduce, []))).toEqual([
    { role: "user", text: "Plan my week", status: "done" },
    { role: "assistant", text: "Claude AI usage limit reached|1800000000", status: "done" },
    { role: "assistant", text: "Here is your week", status: "done" },
  ])
})

test("a CLI session is continued only by the engine that opened it", () => {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 0)

  // Chats from before the engine was kept continue on whichever engine runs.
  storage.sql.exec("UPDATE threads SET resume_cursor = 'old' WHERE id = ?", threadId)
  expect(resumeCursorOf(storage, threadId, "codex")).toBe("old")

  setResumeCursor(storage, threadId, "s1", "claude-code")
  expect(resumeCursorOf(storage, threadId, "claude-code")).toBe("s1")
  expect(resumeCursorOf(storage, threadId, "codex")).toBeNull()

  setResumeCursor(storage, threadId, null)
  expect(resumeCursorOf(storage, threadId, "claude-code")).toBeNull()
})
