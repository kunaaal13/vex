import { afterEach, describe, expect, test } from "bun:test"

import { MAX_NOTE_LENGTH } from "@vex/core/chat/events"
import type { ChatMessage } from "@vex/core/chat/messages"
import {
  bringBackPrompt,
  type ChatNote,
  cleanNote,
  freshNotes,
  notesSection,
  NOTES_IN_CONTEXT,
  reduceNotes,
  SIDE_CHAT_IDLE_MS,
  sideChatExpiry,
  sideChatTitle,
  sideMessagesAfter,
  sideQuestion,
} from "@vex/core/chat/side-chats"
import { reduceTurnTimes } from "@vex/core/chat/turn-times"
import { appendEvent } from "@vex/server/chat/event-store"
import { threadMessages } from "@vex/server/chat/history-store"
import { createThread, endTurn, listThreads, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import {
  bindChatProject,
  bindChatRunner,
  chatProjectOf,
  chatRunnerOf,
} from "@vex/server/projects/chat-project-store"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  bringBackSource,
  bringBackSourceCurrent,
  createSideChat,
  lastTurnOf,
  markBroughtBack,
  notesOf,
  sideChatForRequest,
  sideChatOf,
  turnBefore,
} from "./side-chat-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const note = (seq: number, turnId: number, text = `note ${seq}`): ChatNote => ({
  seq,
  turnId,
  text,
  from: { threadId: 9, title: "Visa rules" },
})

const message = (
  role: ChatMessage["role"],
  text: string,
  seq: number,
  status: ChatMessage["status"] = "done",
): ChatMessage => ({ threadId: 2, turnId: 1, role, text, status, firstSeq: seq, lastSeq: seq })

describe("sideQuestion", () => {
  test("reads /btw with or without a question", () => {
    expect(sideQuestion("/btw what is a visa run?")).toBe("what is a visa run?")
    expect(sideQuestion("  /BTW  two\nlines ")).toBe("two\nlines")
    expect(sideQuestion("/btw")).toBe("")
  })

  test("leaves other text alone", () => {
    expect(sideQuestion("btw, also this")).toBeNull()
    expect(sideQuestion("/btwx")).toBeNull()
    expect(sideQuestion("ask /btw later")).toBeNull()
  })
})

test("sideChatTitle takes the first line, cut", () => {
  expect(sideChatTitle("Is it open on Sundays?\nAnd holidays?")).toBe("Is it open on Sundays?")
  expect(sideChatTitle("x".repeat(200))).toHaveLength(80)
  expect(sideChatTitle("  ")).toBe("Side chat")
})

describe("sideChatExpiry", () => {
  test("archives a side chat idle for a day", () => {
    expect(sideChatExpiry({ lastAt: 0, now: SIDE_CHAT_IDLE_MS, running: false })).toEqual({
      archive: true,
    })
  })

  test("looks again when it would next be idle that long", () => {
    expect(sideChatExpiry({ lastAt: 1000, now: 5000, running: false })).toEqual({
      archive: false,
      checkAt: 1000 + SIDE_CHAT_IDLE_MS,
    })
  })

  test("never archives while a reply runs", () => {
    expect(sideChatExpiry({ lastAt: 0, now: 2 * SIDE_CHAT_IDLE_MS, running: true })).toEqual({
      archive: false,
      checkAt: 3 * SIDE_CHAT_IDLE_MS,
    })
  })
})

test("sideMessagesAfter keeps the side chat's own finished messages", () => {
  const messages = [
    message("user", "copied", 3),
    message("user", "own", 6),
    message("assistant", "", 7),
    message("assistant", "partial", 8, "streaming"),
    message("assistant", "answer", 9),
  ]

  expect(sideMessagesAfter(messages, 5).map((entry) => entry.text)).toEqual(["own", "answer"])
})

test("bringBackPrompt names the chat and keeps the newest messages in order", () => {
  const prompt = bringBackPrompt("Trip", [
    message("user", "old ".repeat(2000), 1),
    message("user", "Visa on arrival?", 2),
    message("assistant", "Yes, 30 days.", 3),
  ])

  expect(prompt).toContain('chat "Trip"')
  expect(prompt.indexOf("User: Visa on arrival?")).toBeLessThan(prompt.indexOf("Assistant: Yes"))
})

test("cleanNote trims labels and quotes and cuts to fit", () => {
  expect(cleanNote('Summary: "Visas last 30 days."')).toBe("Visas last 30 days.")
  expect(cleanNote("  ")).toBeNull()
  expect(cleanNote("a".repeat(MAX_NOTE_LENGTH + 50))).toHaveLength(MAX_NOTE_LENGTH)
})

describe("notes for the engine", () => {
  test("notesSection lists the newest notes with their side chat", () => {
    const notes = Array.from({ length: NOTES_IN_CONTEXT + 2 }, (_, index) => note(index + 1, 1))
    const section = notesSection(notes)

    expect(section).toContain('From the side chat "Visa rules": note 7')
    expect(section).not.toContain("note 2\n")
    expect(section.split("\n")).toHaveLength(NOTES_IN_CONTEXT + 1)
    expect(notesSection([])).toBe("")
  })

  test("freshNotes are the ones on the chat's previous turn", () => {
    const notes = [note(1, 4), note(2, 7), note(3, 7)]

    expect(freshNotes(notes, 7).map((entry) => entry.seq)).toEqual([2, 3])
    expect(freshNotes(notes, null)).toEqual([])
  })
})

test("reduceNotes folds note events and skips the rest", () => {
  const base = { threadId: 1, turnId: 2, at: 0 }
  const folded = [
    { ...base, seq: 1, event: { type: "done" as const } },
    {
      ...base,
      seq: 2,
      event: { type: "note" as const, text: "Found it", from: { threadId: 9, title: "Visa" } },
    },
  ].reduce(reduceNotes, [])

  expect(folded).toEqual([
    { seq: 2, turnId: 2, text: "Found it", from: { threadId: 9, title: "Visa" } },
  ])
})

test("a note does not move its turn's footer", () => {
  const base = { threadId: 1, turnId: 2, at: 0 }
  const times = reduceTurnTimes(reduceTurnTimes([], { ...base, seq: 1, event: { type: "done" } }), {
    ...base,
    seq: 2,
    event: { type: "note", text: "x", from: { threadId: 9, title: "t" } },
  })

  expect(times[0]?.lastSeq).toBe(1)
})

const PROJECT = {
  projectId: 4,
  environment: "worktree",
  worktreePath: "/fixture/project/.vex/worktrees/chat",
  branch: "vex/chat",
} as const
const RUNNER = { kind: "runner", runnerId: "fixture-runner" } as const

/** A chat with one finished turn: a question and its reply. */
function setupChat(withWorkspace = false) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 0, "Trip")

  if (withWorkspace) {
    bindChatProject(storage, threadId, PROJECT)
    bindChatRunner(storage, threadId, RUNNER, false)
  }

  const first = startTurn(storage, threadId, 1)

  appendEvent(storage, {
    threadId,
    turnId: first,
    at: 1,
    event: { type: "user_msg", text: "Plan Goa", clientId: "c1" },
  })
  appendEvent(storage, { threadId, turnId: first, at: 2, event: { type: "text", delta: "Ok" } })
  appendEvent(storage, { threadId, turnId: first, at: 3, event: { type: "done" } })
  endTurn(storage, first, "done", 3)

  return { storage, threadId, first }
}

function setupSideChat() {
  const { storage, threadId } = setupChat()
  const sideId = createSideChat(storage, {
    threadId,
    requestId: "fixture-side-request",
    questionHash: "fixture-question-hash",
    title: "Fixture side chat",
    now: 20,
  })
  const side = sideId === null ? null : sideChatOf(storage, sideId)

  if (!side) throw new Error("Expected a fixture side chat")

  return { storage, side }
}

function appendSideReply(
  storage: DurableObjectStorage,
  threadId: number,
  at: number,
  text: string,
) {
  const turnId = startTurn(storage, threadId, at)

  appendEvent(storage, {
    threadId,
    turnId,
    at,
    event: { type: "user_msg", text: `Fixture question ${at}`, clientId: `fixture-${at}` },
  })
  appendEvent(storage, { threadId, turnId, at, event: { type: "text", delta: text } })
  appendEvent(storage, { threadId, turnId, at, event: { type: "done" } })
  endTurn(storage, turnId, "done", at)
}

describe("side chat store", () => {
  test("forks through the newest finished turn, leaving a running one behind", () => {
    const { storage, threadId } = setupChat()
    const running = startTurn(storage, threadId, 10)

    appendEvent(storage, {
      threadId,
      turnId: running,
      at: 10,
      event: { type: "user_msg", text: "Now Kerala", clientId: "c2" },
    })

    const sideId = createSideChat(storage, {
      threadId,
      requestId: "req-12345",
      questionHash: "fixture-question-hash",
      title: "Visa?",
      now: 20,
    })

    if (sideId === null) throw new Error("The side chat was not created")

    expect(threadMessages(storage, sideId).map((entry) => entry.text)).toEqual(["Plan Goa", "Ok"])

    const row = sideChatOf(storage, sideId)
    const listed = listThreads(storage).find((thread) => thread.id === sideId)

    expect(row?.parent_thread_id).toBe(threadId)
    expect(listed?.side).toEqual({ parentId: threadId, forkedSeq: row?.forked_seq ?? -1 })
    expect(listThreads(storage).find((thread) => thread.id === threadId)?.side).toBeNull()
  })

  test("refuses a chat with no finished turn", () => {
    const { storage } = setupChat()
    const empty = createThread(storage, 0, "Empty")

    expect(
      createSideChat(storage, {
        threadId: empty,
        requestId: "req-abcdef",
        questionHash: "fixture-question-hash",
        title: "x",
        now: 1,
      }),
    ).toBeNull()
  })

  test("a side-chat receipt replays only from the original parent", () => {
    const { storage, side } = setupSideChat()
    const otherParent = createThread(storage, 25, "Other chat")
    const before = listThreads(storage)

    expect(
      sideChatForRequest(storage, side.request_id, side.parent_thread_id, "fixture-question-hash"),
    ).toEqual({
      threadId: side.thread_id,
      legacy: false,
    })
    expect(sideChatForRequest(storage, side.request_id, side.parent_thread_id, "different")).toBe(
      "conflict",
    )
    expect(sideChatForRequest(storage, side.request_id, otherParent, "fixture-question-hash")).toBe(
      "conflict",
    )
    expect(
      sideChatForRequest(storage, "unused-request", otherParent, "fixture-question-hash"),
    ).toBeNull()
    expect(listThreads(storage)).toEqual(before)
  })

  test.each([
    { step: "receipt", trigger: "BEFORE INSERT ON side_chats" },
    { step: "workspace binding", trigger: "BEFORE UPDATE OF runs_on ON threads" },
  ])("a failed $step rolls back the fork and allows the same request to retry", ({ trigger }) => {
    const { storage, threadId } = setupChat(true)
    const input = {
      threadId,
      requestId: "fixture-retry",
      questionHash: "fixture-question-hash",
      title: "Fixture side chat",
      now: 20,
    }
    const counts = () =>
      storage.sql
        .exec(`SELECT (SELECT COUNT(*) FROM threads) AS threads,
          (SELECT COUNT(*) FROM turns) AS turns, (SELECT COUNT(*) FROM events) AS events,
          (SELECT COUNT(*) FROM messages) AS messages`)
        .one()
    const before = counts()

    storage.sql.exec(`CREATE TRIGGER fail_side_chat ${trigger}
      BEGIN SELECT RAISE(ABORT, 'Fixture side chat write failed'); END`)

    expect(() => createSideChat(storage, input)).toThrow("Fixture side chat write failed")
    expect(sideChatForRequest(storage, input.requestId, threadId, input.questionHash)).toBeNull()
    expect(counts()).toEqual(before)

    storage.sql.exec("DROP TRIGGER fail_side_chat")
    const sideId = createSideChat(storage, input)

    if (sideId === null) throw new Error("The retry did not create a side chat")

    expect(sideChatForRequest(storage, input.requestId, threadId, input.questionHash)).toEqual({
      threadId: sideId,
      legacy: false,
    })
    expect(threadMessages(storage, sideId).map(({ text }) => text)).toEqual(["Plan Goa", "Ok"])
    expect(chatProjectOf(storage, sideId)).toEqual(PROJECT)
    expect(chatRunnerOf(storage, sideId)).toEqual(RUNNER)
  })

  test("reads notes back with their turn, and the turn before", () => {
    const { storage, threadId, first } = setupChat()

    appendEvent(storage, {
      threadId,
      turnId: first,
      at: 5,
      event: { type: "note", text: "30 days", from: { threadId: 3, title: "Visa?" } },
    })

    const next = startTurn(storage, threadId, 6)

    expect(notesOf(storage, threadId)).toEqual([
      { seq: 4, turnId: first, text: "30 days", from: { threadId: 3, title: "Visa?" } },
    ])
    expect(turnBefore(storage, threadId, next)).toBe(first)
    expect(threadMessages(storage, threadId)).toHaveLength(2)
  })

  test("Bring back consumes the captured range and leaves a later reply eligible", () => {
    const { storage, side } = setupSideChat()

    appendSideReply(storage, side.thread_id, 30, "First fixture reply")

    const captured = bringBackSource(storage, side)

    expect(captured.messages.map((entry) => entry.text)).toEqual([
      "Fixture question 30",
      "First fixture reply",
    ])

    appendSideReply(storage, side.thread_id, 40, "Later fixture reply")

    expect(bringBackSourceCurrent(storage, side)).toBe(true)
    markBroughtBack(storage, side.thread_id, captured.through)
    expect(bringBackSourceCurrent(storage, side)).toBe(false)

    const current = sideChatOf(storage, side.thread_id)

    if (!current) throw new Error("Expected the updated fixture side chat")

    expect(current.brought_back_seq).toBe(captured.through)
    expect(bringBackSource(storage, current).messages.map((entry) => entry.text)).toEqual([
      "Fixture question 40",
      "Later fixture reply",
    ])
  })

  test("a failed Bring back cursor write leaves no note and the same work can retry", () => {
    const { storage, side } = setupSideChat()

    appendSideReply(storage, side.thread_id, 30, "Fixture side answer")

    const { through } = bringBackSource(storage, side)
    const turnId = lastTurnOf(storage, side.parent_thread_id)

    if (turnId === null) throw new Error("Expected a parent turn")

    const text = "Fixture note"
    const persist = () =>
      appendEvent(
        storage,
        {
          threadId: side.parent_thread_id,
          turnId,
          at: 35,
          event: { type: "note", text, from: { threadId: side.thread_id, title: "Fixture" } },
        },
        (sameStorage) => {
          markBroughtBack(sameStorage, side.thread_id, through)
        },
      )

    storage.sql.exec(`CREATE TRIGGER fail_bring_back BEFORE UPDATE OF brought_back_seq ON side_chats
      BEGIN SELECT RAISE(ABORT, 'Fixture cursor write failed'); END`)

    expect(persist).toThrow("Fixture cursor write failed")
    expect(notesOf(storage, side.parent_thread_id)).toEqual([])
    expect(bringBackSourceCurrent(storage, side)).toBe(true)

    storage.sql.exec("DROP TRIGGER fail_bring_back")
    persist()

    expect(notesOf(storage, side.parent_thread_id).map((entry) => entry.text)).toEqual([text])
    expect(sideChatOf(storage, side.thread_id)?.brought_back_seq).toBe(through)
    expect(bringBackSourceCurrent(storage, side)).toBe(false)
  })

  test("an old Bring back snapshot does not match a missing or different side chat", () => {
    const { storage, side } = setupSideChat()

    expect(bringBackSourceCurrent(storage, side)).toBe(true)
    expect(bringBackSourceCurrent(storage, { ...side, parent_thread_id: 999 })).toBe(false)
    expect(bringBackSourceCurrent(storage, { ...side, forked_seq: side.forked_seq + 1 })).toBe(
      false,
    )

    storage.sql.exec(
      "UPDATE side_chats SET request_id = 'replacement' WHERE thread_id = ?",
      side.thread_id,
    )
    expect(bringBackSourceCurrent(storage, side)).toBe(false)

    storage.sql.exec("DELETE FROM side_chats WHERE thread_id = ?", side.thread_id)
    expect(bringBackSourceCurrent(storage, side)).toBe(false)
  })
})
