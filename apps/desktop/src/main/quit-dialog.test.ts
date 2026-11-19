import { expect, test } from "bun:test"

import type { DesktopQuitAnswer, DesktopQuitRequest } from "@vex/core/protocol/desktop"

import { answerQuit, askQuit, pendingQuit, type QuitPage } from "./quit-dialog"

/** One running turn, as the runner reports it. */
const turn = { text: "Tidy the settings page", startedAt: 1 }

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
  const answer = askQuit(fake.page, { turns: [turn, { text: "Review", startedAt: 2 }] })

  expect(fake.reveals()).toBe(1)
  expect(fake.sent).toEqual([{ turns: [turn, { text: "Review", startedAt: 2 }] }])
  expect(pendingQuit()?.turns).toHaveLength(2)

  answerQuit({ quit: false })

  expect(await answer).toEqual({ quit: false })
  expect(pendingQuit()).toBeNull()
  expect(fake.watching()).toBe(false)
})

test("a page that mounted late still finds the question waiting", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, { turns: [turn] })

  // The page asks for the question itself instead of relying on the push it may have missed.
  expect(pendingQuit()).toEqual({ turns: [turn] })

  answerQuit({ quit: true })
  expect(await answer).toEqual({ quit: true })
})

test("a page that goes away mid-question lets the quit finish", async () => {
  const fake = fakePage()
  const answer = askQuit(fake.page, { turns: [turn] })

  fake.leave()

  const decided: DesktopQuitAnswer | null = await answer

  expect(decided).toEqual({ quit: true })
  expect(pendingQuit()).toBeNull()
})

test("no page to ask quits instead of holding the app open", async () => {
  expect(await askQuit(null, { turns: [turn] })).toBeNull()
  expect(pendingQuit()).toBeNull()
})

test("an answer with no question open is ignored", () => {
  answerQuit({ quit: true })

  expect(pendingQuit()).toBeNull()
})
