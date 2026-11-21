import { expect, jest, test } from "bun:test"

import type { DesktopQuitAnswer, DesktopQuitRequest } from "@vex/core/protocol/desktop"

import {
  answerQuit,
  askQuit,
  cancelQuit,
  confirmQuitAgain,
  pendingQuit,
  type QuitPage,
} from "./quit-dialog"

/** One running turn, as the runner reports it. */
const turn = { id: "turn-1", text: "Tidy the settings page", startedAt: 1 }

/** A question as the app builds it. */
const question = { id: "quit-1", count: 1, turns: [turn] }

/** A page that records the question it was sent and when its window was brought up. */
function fakePage() {
  const sent: DesktopQuitRequest[] = []
  let reveal = 0
  let gone: (() => void) | null = null

  const withdrawn: string[] = []

  const page: QuitPage = {
    reveal: () => {
      reveal += 1
    },
    withdraw: (id) => {
      withdrawn.push(id)
    },
    send: (request) => {
      sent.push(request)
    },
    onGone: (listener) => {
      gone = listener

      return () => {
        gone = null
      }
    },
  }

  return {
    page,
    sent,
    withdrawn,
    reveals: () => reveal,
    leave: () => gone?.(),
    watching: () => gone !== null,
  }
}

test("the question reaches the page, with its window brought up first", async () => {
  const fake = fakePage()
  const twoTurns = {
    id: "quit-2",
    count: 2,
    turns: [turn, { id: "turn-2", text: "Review", startedAt: 2 }],
  }
  const answer = askQuit(fake.page, twoTurns)

  expect(fake.reveals()).toBe(1)
  expect(fake.sent).toEqual([twoTurns])
  expect(pendingQuit()).toEqual(twoTurns)

  answerQuit({ id: twoTurns.id, quit: false })

  expect(await answer).toEqual({ id: twoTurns.id, quit: false })
  expect(pendingQuit()).toBeNull()
  expect(fake.watching()).toBe(false)
  expect(fake.withdrawn).toEqual([])
})

test("a page that mounted late still finds the question waiting", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, question)

  // The page asks for the question itself instead of relying on the push it may have missed.
  expect(pendingQuit()).toEqual(question)

  answerQuit({ id: question.id, quit: true })
  expect(await answer).toEqual({ id: question.id, quit: true })
})

test("a page that goes away mid-question lets the quit finish", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, question)

  fake.leave()

  const decided: DesktopQuitAnswer | null = await answer

  expect(decided).toEqual({ id: question.id, quit: true })
  expect(pendingQuit()).toBeNull()
})

test("no page to ask quits instead of holding the app open", async () => {
  expect(await askQuit(null, question)).toBeNull()
  expect(pendingQuit()).toBeNull()
})

test("a second answer cannot change a question already settled", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, question)

  answerQuit({ id: question.id, quit: false })
  await answer

  expect(answerQuit({ id: question.id, quit: true })).toBe(false)
  expect(await answer).toEqual({ id: question.id, quit: false })
  expect(pendingQuit()).toBeNull()
})

test("an answer for another question is ignored", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, question)

  expect(answerQuit({ id: "another-question", quit: true })).toBe(false)
  expect(pendingQuit()).toEqual(question)

  answerQuit({ id: question.id, quit: false })
  expect(await answer).toEqual({ id: question.id, quit: false })
})

test("closing the window answers the question with no and takes it off the page", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, question)

  expect(cancelQuit()).toBe(true)
  expect(await answer).toEqual({ id: question.id, quit: false })
  expect(fake.withdrawn).toEqual([question.id])
})

test("a repeated quit answers the open question", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, question)

  expect(confirmQuitAgain()).toBe(true)
  expect(await answer).toEqual({ id: question.id, quit: true })
  expect(fake.withdrawn).toEqual([question.id])
})

test("a page that never answers leaves the app running after the timeout", async () => {
  jest.useFakeTimers()

  try {
    const fake = fakePage()
    const answer = askQuit(fake.page, question)
    let settled = false

    void answer.finally(() => {
      settled = true
    })

    jest.advanceTimersByTime(59_000)
    await Promise.resolve()
    expect(settled).toBe(false)

    jest.advanceTimersByTime(1_500)
    expect(await answer).toEqual({ id: question.id, quit: false })
    expect(pendingQuit()).toBeNull()
    expect(fake.withdrawn).toEqual([question.id])
  } finally {
    jest.useRealTimers()
  }
})
