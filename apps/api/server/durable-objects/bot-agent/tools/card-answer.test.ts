import { afterEach, expect, test } from "bun:test"

import { cardById } from "@vex/server/chat/card-queries"
import { appendEvent } from "@vex/server/chat/event-store"
import { createThread, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { initialState } from "../host"
import { recordCardAnswer } from "./card-answer"

const cleanup: (() => void)[] = []
const answer = { type: "answer", cardId: "question", decision: "allow", reply: "Yes" } as const

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function fixture() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)
  const threadId = createThread(storage, 0)
  const turnId = startTurn(storage, threadId, 1)

  appendEvent(storage, {
    threadId,
    turnId,
    at: 2,
    event: { type: "approval", cardId: answer.cardId, action: "ask_user", detail: "Continue?" },
  })

  const card = cardById(storage, answer.cardId)

  if (!card) throw new Error("Expected an open question")

  return { host: { storage, state: initialState() }, card }
}

test("a committed answer wakes only its waiter even if live publication fails", () => {
  const { host, card } = fixture()
  const replies: (string | undefined)[] = []

  host.state.waiting.set("another question", () => {
    throw new Error("not the answered card")
  })
  host.state.waiting.set(card.id, (_decision, _reason, reply) => {
    expect(cardById(host.storage, card.id)?.state).toBe("allowed")
    replies.push(reply)
  })

  recordCardAnswer(host, card, answer, () => {
    throw new Error("socket unavailable")
  })

  expect(replies).toEqual(["Yes"])
  expect([...host.state.waiting.keys()]).toEqual(["another question"])
})

test("a failed durable answer never wakes the waiter or announces success", () => {
  const { host, card } = fixture()
  let woke = false
  let published = false

  host.state.waiting.set(card.id, () => {
    woke = true
  })
  host.storage.sql.exec(
    "CREATE TRIGGER reject_answer BEFORE INSERT ON events WHEN NEW.type = 'answer' BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END",
  )

  expect(() =>
    recordCardAnswer(host, card, answer, () => {
      published = true
    }),
  ).toThrow("storage unavailable")
  expect({ awake: woke, published }).toEqual({ awake: false, published: false })
  expect(host.state.waiting.has(card.id)).toBe(true)
  expect(cardById(host.storage, card.id)?.state).toBe("open")
})
