import { afterEach, expect, test } from "bun:test"

import { appendEvent } from "@vex/server/chat/event-store"
import { createThread, endTurn, startTurn } from "@vex/server/chat/thread-store"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { testBotHost } from "../test-host"
import type { BackgroundTurn, BackgroundTurnInput } from "../types"
import { answerGuestRound, type GuestRound } from "./guest-round"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A fresh SQLite database, closed after the test. */
function storage() {
  const { storage: database, close } = sqliteStorage()

  cleanup.push(close)

  return database
}

/** A guest bot whose rounds are admitted for real and answered when the test says. */
function setup() {
  const asked: BackgroundTurnInput[] = []
  const answers: ((reply: string) => void)[] = []

  const fixture = testBotHost(storage(), {
    backgroundTurn: (input) => {
      const database = fixture.host.storage
      const turnId = startTurn(database, input.threadId, 200)
      const log = (event: Parameters<typeof appendEvent>[1]["event"]) =>
        appendEvent(database, { threadId: input.threadId, turnId, event, at: 200 })

      log({ type: "user_msg", text: input.text, clientId: input.clientId, origin: input.origin })
      asked.push(input)

      return new Promise<BackgroundTurn>((resolve) => {
        answers.push((reply) => {
          log({ type: "text", delta: reply })
          log({ type: "done" })
          endTurn(database, turnId, "done", 300)
          resolve({ status: "ran", turnId, reply })
        })
      })
    },
  })

  const round: GuestRound = {
    threadId: createThread(fixture.host.storage, 100),
    clientId: "opinion:1:7:1:0",
    text: "What would you change?",
    engine: { engineId: "codex", model: "gpt-5.5" },
  }

  return { ...fixture, asked, answers, round }
}

test("a round asked again while the guest answers is running, not failed", async () => {
  const { host, asked, answers, round } = setup()

  const first = answerGuestRound(host, round)
  const again = await answerGuestRound(host, round)

  expect(again).toEqual({ text: "", running: true })
  expect(asked.length).toBe(1)
  expect(asked[0]).toMatchObject({ guest: round.engine, origin: "synthetic", notify: false })

  answers[0]?.("Keep the cache, drop the retry.")

  expect(await first).toEqual({ text: "Keep the cache, drop the retry." })
})

test("a round asked again after it ended gets the same answer without a new turn", async () => {
  const { host, asked, answers, round } = setup()

  const first = answerGuestRound(host, round)

  answers[0]?.("Ship it.")
  await first

  expect(await answerGuestRound(host, round)).toEqual({ text: "Ship it." })
  expect(asked.length).toBe(1)
})
