import { describe, expect, test } from "bun:test"

import { MAX_REPLY_LENGTH } from "@vex/core/protocol/event-log"

import {
  ASK_USER,
  ASK_USER_UNANSWERED,
  askUserOutput,
  composerAnswer,
  type OpenCard,
} from "./ask-user"

const question = (id: string, threadId: number, seq: number): OpenCard => ({
  id,
  thread_id: threadId,
  turn_id: 7,
  action: ASK_USER.name,
  opened_seq: seq,
})

const approval: OpenCard = {
  id: "approve-1",
  thread_id: 1,
  turn_id: 7,
  action: "web_fetch",
  opened_seq: 1,
}

describe("composerAnswer", () => {
  test("a chat message answers the oldest open question in its chat", () => {
    const cards = [question("q2", 1, 9), question("q1", 1, 4), question("other", 2, 1)]

    expect(composerAnswer({ cards, threadId: 1, text: "  Ship it  ", files: 0 })).toEqual({
      cardId: "q1",
      turnId: 7,
      reply: "Ship it",
    })
  })

  test("approval cards keep queuing the message", () => {
    expect(composerAnswer({ cards: [approval], threadId: 1, text: "yes", files: 0 })).toBeNull()
    expect(
      composerAnswer({
        cards: [approval, question("q1", 1, 5)],
        threadId: 1,
        text: "yes",
        files: 0,
      })?.cardId,
    ).toBe("q1")
  })

  test("a question in another chat is not answered", () => {
    expect(
      composerAnswer({ cards: [question("q1", 2, 1)], threadId: 1, text: "yes", files: 0 }),
    ).toBeNull()
  })

  test("files, empty text and over-long text still queue", () => {
    const cards = [question("q1", 1, 1)]

    expect(composerAnswer({ cards, threadId: 1, text: "see file", files: 1 })).toBeNull()
    expect(composerAnswer({ cards, threadId: 1, text: "   ", files: 0 })).toBeNull()
    expect(
      composerAnswer({ cards, threadId: 1, text: "a".repeat(MAX_REPLY_LENGTH + 1), files: 0 }),
    ).toBeNull()
  })
})

describe("askUserOutput", () => {
  test("an answer reaches the model as the user's words", () => {
    expect(askUserOutput("allow", "Paris")).toBe('The user answered: "Paris"')
  })

  test("no answer in time ends the turn instead of guessing", () => {
    expect(askUserOutput("expired", undefined)).toBe(ASK_USER_UNANSWERED)
    expect(ASK_USER_UNANSWERED).toContain("end your turn now")
  })
})
