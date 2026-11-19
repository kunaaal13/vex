import { expect, jest, test } from "bun:test"

import type { DesktopQuitAnswer, DesktopQuitRequest } from "@vex/core/protocol/desktop"

import { answerQuit, askQuit, pendingQuit, type QuitPage } from "./quit-dialog"

/** One running turn, as the runner reports it. */
const turn = { id: "turn-1", text: "Tidy the settings page", startedAt: 1 }

/** A question as the app builds it. */
const question = { id: "quit-1", count: 1, turns: [turn] }

/** A page that records the question it was sent and when its window was brought up. */
function fakePage() {
  const sent: DesktopQuitRequest[] = []
  let reveal = 0
  let gone: (() => void) | null = null

  const page: QuitPage = {
    reveal: () => {
      reveal += 1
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

  answerQuit({ quit: false })

  expect(await answer).toEqual({ quit: false })
  expect(pendingQuit()).toBeNull()
  expect(fake.watching()).toBe(false)
})

test("a page that mounted late still finds the question waiting", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, question)

  // The page asks for the question itself instead of relying on the push it may have missed.
  expect(pendingQuit()).toEqual(question)

  answerQuit({ quit: true })
  expect(await answer).toEqual({ quit: true })
})

test("a page that goes away mid-question lets the quit finish", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, question)

  fake.leave()

  const decided: DesktopQuitAnswer | null = await answer

  expect(decided).toEqual({ quit: true })
  expect(pendingQuit()).toBeNull()
})

test("no page to ask quits instead of holding the app open", async () => {
  expect(await askQuit(null, question)).toBeNull()
  expect(pendingQuit()).toBeNull()
})

test("a second answer cannot change a question already settled", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, question)

  answerQuit({ quit: false })
  await answer
  answerQuit({ quit: true })

  expect(await answer).toEqual({ quit: false })
  expect(pendingQuit()).toBeNull()
})

test("a page that never answers leaves the app running after the timeout", async () => {
  jest.useFakeTimers()

  try {
    const fake = fakePage()
    const answer = askQuit(fake.page, question)
    let settled = false

    void answer.then(() => {
      settled = true
    })

    jest.advanceTimersByTime(59_000)
    await Promise.resolve()
    expect(settled).toBe(false)

    jest.advanceTimersByTime(1_500)
    expect(await answer).toEqual({ quit: false })
    expect(pendingQuit()).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})
