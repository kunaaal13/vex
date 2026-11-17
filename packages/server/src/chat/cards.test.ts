import { afterEach, describe, expect, test } from "bun:test"

import {
  type ApprovalCard,
  denialSteerText,
  deniedToolOutput,
  reduceCards,
  SUGGEST_ALWAYS_AFTER,
  suggestsAlways,
} from "@vex/core/chat/cards"
import { AnswerInput } from "@vex/core/protocol/bot-socket"
import { type EventRecord, MAX_DENY_REASON_LENGTH } from "@vex/core/protocol/event-log"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/database/durable-migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { allowStreak } from "./event-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A bot whose `cards` hold the given states for one tool, oldest first. */
function withCards(states: readonly string[]) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  states.forEach((state, index) => {
    storage.sql.exec(
      "INSERT INTO cards (id, thread_id, turn_id, action, detail, state, opened_seq) VALUES (?, 1, 1, 'web_fetch', '', ?, ?)",
      `c${index}`,
      state,
      index + 1,
    )
  })

  return storage
}

describe("always-allow suggestion", () => {
  test("the streak counts approvals since the last denial; expiries do not break it", () => {
    expect(
      allowStreak(withCards(["allowed", "denied", "allowed", "expired", "allowed"]), "web_fetch"),
    ).toBe(2)
    expect(allowStreak(withCards(["allowed", "allowed"]), "web_fetch")).toBe(2)
    expect(allowStreak(withCards(["allowed"]), "memory_write")).toBe(0)
  })

  test("only an open card past the threshold suggests it", () => {
    const card: ApprovalCard = {
      id: "c",
      threadId: 1,
      turnId: 1,
      action: "web_fetch",
      detail: "",
      allowedBefore: SUGGEST_ALWAYS_AFTER,
      state: "open",
      openedSeq: 1,
      closedSeq: null,
    }

    expect(suggestsAlways(card)).toBe(true)
    expect(suggestsAlways({ ...card, allowedBefore: SUGGEST_ALWAYS_AFTER - 1 })).toBe(false)
    expect(suggestsAlways({ ...card, state: "allowed" })).toBe(false)
  })
})

/** A denial's reason as `answer` receives it. */
const parse = (reason: string) =>
  AnswerInput.parse({ cardId: "c", decision: "deny", reason }).reason

/** One log record in chat 1, turn 1. */
const record = (seq: number, event: EventRecord["event"]): EventRecord => ({
  seq,
  threadId: 1,
  turnId: 1,
  at: 0,
  event,
})

describe("denial reasons", () => {
  test("a reason is trimmed, blank means none, and longer than the cap is refused", () => {
    expect(parse("  use the staging bucket \n")).toBe("use the staging bucket")
    expect(parse("   ")).toBeUndefined()
    expect(AnswerInput.parse({ cardId: "c", decision: "deny" }).reason).toBeUndefined()
    expect(parse(` ${"a".repeat(MAX_DENY_REASON_LENGTH)} `)).toHaveLength(MAX_DENY_REASON_LENGTH)
    expect(() => parse("a".repeat(MAX_DENY_REASON_LENGTH + 1))).toThrow()
  })

  test("the model reads the user's words as the denied call's result", () => {
    expect(deniedToolOutput(undefined)).toBe(
      "The user declined this tool for now. Do not call it again this turn; answer without it.",
    )
    expect(deniedToolOutput("not on prod")).toBe(
      'The user declined this tool and said: "not on prod". Do not call it again this turn; take what they said into account and answer without it.',
    )
  })

  test("a CLI gets them as the user's own message", () => {
    expect(denialSteerText("rm -rf build", "keep the build folder")).toBe(
      'I denied "rm -rf build". My reason: keep the build folder',
    )
  })

  test("the card keeps the reason once its answer folds in", () => {
    const opened = reduceCards(
      [],
      record(1, { type: "approval", cardId: "c", action: "web_fetch", detail: "" }),
    )
    const [denied] = reduceCards(
      opened,
      record(2, { type: "answer", cardId: "c", decision: "deny", reason: "not now" }),
    )
    const [plain] = reduceCards(
      opened,
      record(2, { type: "answer", cardId: "c", decision: "deny" }),
    )

    expect(denied).toMatchObject({ state: "denied", reason: "not now", closedSeq: 2 })
    expect(plain?.reason).toBeUndefined()
  })
})
