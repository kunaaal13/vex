import { afterEach, describe, expect, test } from "bun:test"

import type { EventRecord } from "@vex/core/chat/events"
import { type ChatMessage, reduce, TRAIL_PAGE_SIZE } from "@vex/core/chat/messages"
import { appendEvent, branchThread, interruptOpenTurns } from "@vex/server/chat/event-store"
import {
  eventsAfter,
  permissionHistory,
  threadMessageTrail,
  threadMessages,
  threadWindowAfter,
} from "@vex/server/chat/history-store"
import { createThread, endTurn, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

type Storage = Parameters<typeof threadMessageTrail>[0]

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A thread with `count` finished turns; each turn has a user message, a reply and a done. */
function turns(count: number) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 0)
  const ids: number[] = []

  for (let index = 0; index < count; index++) {
    const turnId = startTurn(storage, threadId, index * 10)
    const at = index * 10 + 1

    ids.push(turnId)
    appendEvent(storage, {
      threadId,
      turnId,
      at,
      event: { type: "user_msg", text: `q${index}`, clientId: `c${index}` },
    })
    appendEvent(storage, { threadId, turnId, at, event: { type: "text", delta: `a${index}` } })
    appendEvent(storage, { threadId, turnId, at, event: { type: "done" } })
    endTurn(storage, turnId, "done", index * 10 + 2)
  }

  return { storage, threadId, ids }
}

/** Each event as `turn:type`, to assert whole turns and their order. */
const shape = (records: readonly EventRecord[]) =>
  records.map((record) => `${record.turnId}:${record.event.type}`)

test("permission history keeps event order and provenance within the requested thread", () => {
  const { storage, threadId } = turns(2)
  const otherThread = createThread(storage, 30)
  const turnId = startTurn(storage, threadId, 31)
  const otherTurn = startTurn(storage, otherThread, 32)

  appendEvent(storage, {
    threadId,
    turnId,
    at: 33,
    event: { type: "user_msg", text: "owner", clientId: "owner", ownerAuthored: true },
  })
  appendEvent(storage, {
    threadId: otherThread,
    turnId: otherTurn,
    at: 34,
    event: { type: "user_msg", text: "other thread", clientId: "other" },
  })
  appendEvent(storage, { threadId, turnId, at: 35, event: { type: "text", delta: "reply" } })
  endTurn(storage, turnId, "done", 36)

  const branch = branchThread(storage, {
    threadId,
    throughTurnId: turnId,
    title: "branch",
    now: 37,
  })
  const history = permissionHistory(storage, threadId, 2)
  const copied = permissionHistory(storage, branch.threadId, 2)

  expect(history.map(({ message }) => message.text)).toEqual(["owner", "reply"])
  expect(history.map(({ ownerAuthored }) => ownerAuthored)).toEqual([true, false])
  expect(copied.map(({ message }) => message.text)).toEqual(["owner", "reply"])
  expect(copied.map(({ ownerAuthored }) => ownerAuthored)).toEqual([false, false])
  expect(history.map(({ message }) => message.firstSeq)).toEqual(
    threadMessages(storage, threadId)
      .slice(-2)
      .map(({ firstSeq }) => firstSeq),
  )
  expect(copied.map(({ message }) => message.firstSeq)).toEqual(
    threadMessages(storage, branch.threadId)
      .slice(-2)
      .map(({ firstSeq }) => firstSeq),
  )
})

test("retrying interrupted turn closure publishes a single interruption in history", () => {
  const { storage, threadId } = turns(0)
  const turnId = startTurn(storage, threadId, 1)

  appendEvent(storage, { threadId, turnId, at: 2, event: { type: "text", delta: "Partial" } })
  storage.sql.exec(
    "CREATE TRIGGER reject_close BEFORE UPDATE OF ended_at ON turns BEGIN SELECT RAISE(FAIL, 'closure failed'); END",
  )
  expect(() => interruptOpenTurns(storage, 3)).toThrow("closure failed")
  storage.sql.exec("DROP TRIGGER reject_close")
  interruptOpenTurns(storage, 4)
  expect(interruptOpenTurns(storage, 5)).toEqual([])
  expect(threadWindowAfter(storage, threadId, 0, 10).records.map((r) => r.event.type)).toEqual([
    "text",
    "error",
  ])
})

describe("threadWindowAfter", () => {
  test("takes every turn after the cursor when the window is larger than the chat", () => {
    const { storage, threadId, ids } = turns(4)
    const slice = threadWindowAfter(storage, threadId, ids[0] ?? 0, 100)

    expect(shape(slice.records)).toEqual([
      "2:user_msg",
      "2:text",
      "2:done",
      "3:user_msg",
      "3:text",
      "3:done",
      "4:user_msg",
      "4:text",
      "4:done",
    ])
    expect(slice.throughTurn).toBe(ids[3] ?? 0)
    expect(slice.hasLater).toBe(false)
  })

  test("stops at the whole turn holding the Nth message, with later turns still ahead", () => {
    const { storage, threadId, ids } = turns(4)
    // Two messages per turn: the 3rd after turn 1 is turn 3's user message.
    const slice = threadWindowAfter(storage, threadId, ids[0] ?? 0, 3)

    expect(shape(slice.records)).toEqual([
      "2:user_msg",
      "2:text",
      "2:done",
      "3:user_msg",
      "3:text",
      "3:done",
    ])
    expect(slice.throughTurn).toBe(ids[2] ?? 0)
    expect(slice.hasLater).toBe(true)
  })

  test("a window of one message still brings that message's whole turn", () => {
    const { storage, threadId, ids } = turns(3)
    const slice = threadWindowAfter(storage, threadId, ids[0] ?? 0, 1)

    expect(shape(slice.records)).toEqual(["2:user_msg", "2:text", "2:done"])
    expect(slice.throughTurn).toBe(ids[1] ?? 0)
    expect(slice.hasLater).toBe(true)
  })

  test("is empty at the newest turn", () => {
    const { storage, threadId, ids } = turns(3)
    const slice = threadWindowAfter(storage, threadId, ids[2] ?? 0, 10)

    expect(slice.records).toEqual([])
    expect(slice.throughTurn).toBe(ids[2] ?? 0)
    expect(slice.hasLater).toBe(false)
  })
})

/** Messages inserted directly, so seqs and text lengths are exact. */
function trailSetup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)
  storage.sql.exec("INSERT INTO threads (id, title, created_at) VALUES (1, 'A', 0)")
  storage.sql.exec("INSERT INTO threads (id, title, created_at) VALUES (2, 'B', 0)")
  storage.sql.exec("INSERT INTO turns (id, thread_id, started_at) VALUES (1, 1, 0)")
  storage.sql.exec("INSERT INTO turns (id, thread_id, started_at) VALUES (2, 1, 10)")
  storage.sql.exec("INSERT INTO turns (id, thread_id, started_at) VALUES (3, 2, 20)")

  return storage
}

function message(
  storage: Storage,
  input: { id: number; seq: number; text: string; threadId?: number; turnId?: number },
) {
  storage.sql.exec(
    `INSERT INTO messages (id, thread_id, turn_id, role, text, status, first_seq, last_seq)
      VALUES (?, ?, ?, 'user', ?, 'done', ?, ?)`,
    input.id,
    input.threadId ?? 1,
    input.turnId ?? 1,
    input.text,
    input.seq,
    input.seq,
  )
}

describe("threadMessageTrail", () => {
  test("returns the thread's messages after a seq, oldest first", () => {
    const storage = trailSetup()

    for (let index = 0; index < 5; index++) {
      message(storage, { id: index + 1, seq: index + 1, text: `m${index}` })
    }

    message(storage, { id: 6, seq: 6, text: "other thread", threadId: 2, turnId: 3 })

    expect(threadMessageTrail(storage, 1, 0).map((m) => m.firstSeq)).toEqual([1, 2, 3, 4, 5])
    expect(threadMessageTrail(storage, 1, 2).map((m) => m.text)).toEqual(["m2", "m3", "m4"])
    expect(threadMessageTrail(storage, 2, 0).map((m) => m.text)).toEqual(["other thread"])
  })

  test("cuts a long preview to 320 characters", () => {
    const storage = trailSetup()
    const text = "x".repeat(400)

    message(storage, { id: 1, seq: 1, text })

    expect(threadMessageTrail(storage, 1, 0)[0]?.text).toBe("x".repeat(320))
  })

  test("paginates at TRAIL_PAGE_SIZE", () => {
    const storage = trailSetup()
    const total = TRAIL_PAGE_SIZE + 3

    for (let index = 0; index < total; index++) {
      message(storage, { id: index + 1, seq: index + 1, text: `m${index}` })
    }

    const first = threadMessageTrail(storage, 1, 0)

    expect(first).toHaveLength(TRAIL_PAGE_SIZE)
    expect(first[0]?.firstSeq).toBe(1)
    expect(first.at(-1)?.firstSeq).toBe(TRAIL_PAGE_SIZE)

    expect(threadMessageTrail(storage, 1, TRAIL_PAGE_SIZE).map((m) => m.firstSeq)).toEqual([
      TRAIL_PAGE_SIZE + 1,
      TRAIL_PAGE_SIZE + 2,
      TRAIL_PAGE_SIZE + 3,
    ])
  })
})

/** A thread holding one user message in an open turn, ready for a streamed reply. */
function openedTurn() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 0)
  const turnId = startTurn(storage, threadId, 0)

  appendEvent(storage, {
    threadId,
    turnId,
    at: 1,
    event: { type: "user_msg", text: "hi", clientId: "c1" },
  })

  return { storage, threadId, turnId }
}

/** The projected message rows as stored on disk. */
function rows(storage: Storage) {
  return storage.sql
    .exec<{ role: string; text: string; status: string; last_seq: number }>(
      "SELECT role, text, status, last_seq FROM messages ORDER BY first_seq",
    )
    .toArray()
}

/** The chat folded from the raw log, which is what the browser replays. */
function foldedChat(storage: Storage, threadId: number): ChatMessage[] {
  let messages: readonly ChatMessage[] = []

  for (const record of eventsAfter(storage, threadId, 0)) messages = reduce(messages, record)

  return [...messages]
}

describe("a message's text", () => {
  test("projects each delta before the reply closes", () => {
    const { storage, threadId, turnId } = openedTurn()

    appendEvent(storage, { threadId, turnId, at: 2, event: { type: "text", delta: "Hel" } })
    const second = appendEvent(storage, {
      threadId,
      turnId,
      at: 3,
      event: { type: "text", delta: "lo" },
    })
    const [streaming] = rows(storage).filter((row) => row.role === "assistant")

    expect(streaming?.text).toBe("Hello")
    expect(streaming?.last_seq).toBe(second.seq)
    expect(threadMessages(storage, threadId)[1]?.text).toBe("Hello")

    const done = appendEvent(storage, { threadId, turnId, at: 4, event: { type: "done" } })
    const [settled] = rows(storage).filter((row) => row.role === "assistant")

    expect(settled).toEqual({
      role: "assistant",
      text: "Hello",
      status: "done",
      last_seq: done.seq,
    })
    expect(threadMessages(storage, threadId)).toEqual(foldedChat(storage, threadId))
  })

  test("keeps a failure's words after what the reply already said", () => {
    const { storage, threadId, turnId } = openedTurn()

    appendEvent(storage, { threadId, turnId, at: 2, event: { type: "text", delta: "Hi" } })
    appendEvent(storage, {
      threadId,
      turnId,
      at: 3,
      event: { type: "error", message: "Rate limited" },
    })

    const [failed] = rows(storage).filter((row) => row.role === "assistant")

    expect(failed?.text).toBe("Hi\n\nRate limited")
    expect(failed?.status).toBe("error")
    expect(threadMessages(storage, threadId)).toEqual(foldedChat(storage, threadId))
  })

  test("settles a reply a steer cut short at the message that steered in", () => {
    const { storage, threadId, turnId } = openedTurn()

    appendEvent(storage, { threadId, turnId, at: 2, event: { type: "text", delta: "One" } })
    appendEvent(storage, { threadId, turnId, at: 3, event: { type: "text", delta: " two" } })
    appendEvent(storage, {
      threadId,
      turnId,
      at: 4,
      event: { type: "user_msg", text: "hold on", clientId: "c2" },
    })

    expect(rows(storage).map((row) => [row.role, row.text, row.status])).toEqual([
      ["user", "hi", "done"],
      ["assistant", "One two", "done"],
      ["user", "hold on", "done"],
    ])
    expect(threadMessages(storage, threadId)).toEqual(foldedChat(storage, threadId))
  })

  test("cuts a streaming reply's trail preview the way a settled one is cut", () => {
    const { storage, threadId, turnId } = openedTurn()

    appendEvent(storage, {
      threadId,
      turnId,
      at: 2,
      event: { type: "text", delta: "x".repeat(400) },
    })

    const trail = threadMessageTrail(storage, threadId, 0)

    expect(trail.map((message) => message.text.length)).toEqual([2, 320])
  })
})
