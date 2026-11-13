import { afterEach, describe, expect, test } from "bun:test"

import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { sqliteStorage } from "@kriyabot/test-support/sqlite-storage"

import {
  HISTORY_SEARCH_LIMIT,
  HistorySearchInput,
  readHistory,
  searchHistory,
} from "./history-search"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A chat with messages; `open` leaves the last turn running. */
function setup(texts: string[], open = false) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)
  storage.sql.exec("INSERT INTO threads (id, title, created_at) VALUES (1, 'Invoices', 0)")
  storage.sql.exec("INSERT INTO threads (id, title, created_at) VALUES (2, 'Travel', 0)")

  texts.forEach((text, index) => {
    const seq = index + 1
    const running = open && index === texts.length - 1

    storage.sql.exec(
      "INSERT INTO turns (id, thread_id, started_at, ended_at, outcome) VALUES (?, ?, ?, ?, ?)",
      seq,
      seq % 2 === 0 ? 2 : 1,
      seq,
      running ? null : seq,
      running ? null : "done",
    )
    storage.sql.exec(
      `INSERT INTO messages (thread_id, turn_id, role, text, status, first_seq, last_seq)
        VALUES (?, ?, ?, ?, 'done', ?, ?)`,
      seq % 2 === 0 ? 2 : 1,
      seq,
      index % 2 === 0 ? "user" : "assistant",
      text,
      seq,
      seq,
    )
  })

  return storage
}

/** A search result page, as the tool returns it. */
interface SearchPage {
  matches: { seq: number; chat: string; text: string }[]
  nextBefore: number | null
}

const parse = (json: string): SearchPage => {
  const page: SearchPage = JSON.parse(json)

  return page
}

describe("history_search", () => {
  test("finds words case-insensitively, newest first, with the chat", () => {
    const storage = setup(["Acme invoice is late", "Flight to Pune", "acme paid the INVOICE"])
    const result = parse(searchHistory(storage, { query: "Invoice" }))

    expect(result.matches.map((match) => [match.seq, match.chat])).toEqual([
      [3, "Invoices"],
      [1, "Invoices"],
    ])
    expect(result.nextBefore).toBeNull()
  })

  test("pages with before and filters by chat", () => {
    const storage = setup(
      Array.from({ length: HISTORY_SEARCH_LIMIT + 2 }, (_, index) => `note ${index}`),
    )

    const first = parse(searchHistory(storage, { query: "note" }))
    const before = first.nextBefore ?? undefined
    const older = parse(searchHistory(storage, { query: "note", before }))

    expect(first.matches).toHaveLength(HISTORY_SEARCH_LIMIT)
    expect(older.matches.map((match) => match.seq)).toEqual([2, 1])
    expect(parse(searchHistory(storage, { query: "note", threadId: 2 })).matches.length).toBe(6)
  })

  test("leaves out a turn still running", () => {
    const storage = setup(["secret plan", "secret plan again"], true)

    expect(parse(searchHistory(storage, { query: "secret" })).matches.map((m) => m.seq)).toEqual([
      1,
    ])
  })

  test("rejects a too-short query", () => {
    const storage = setup(["hello"])

    expect(() => searchHistory(storage, HistorySearchInput.parse({ query: "h" }))).toThrow()
  })
})

describe("history_read", () => {
  test("shows the message with its neighbours in the same chat", () => {
    const storage = setup(["a1", "b2", "a3", "b4", "a5", "b6", "a7", "b8", "a9"])

    const result: {
      chat: string
      messages: { seq: number }[]
    } = JSON.parse(readHistory(storage, { seq: 5 }))

    expect(result.chat).toBe("Invoices")
    expect(result.messages.map((message) => message.seq)).toEqual([1, 3, 5, 7, 9])
  })

  test("names an unknown seq", () => {
    const storage = setup(["only"])

    expect(() => readHistory(storage, { seq: 99 })).toThrow("No finished message with seq 99")
  })
})
