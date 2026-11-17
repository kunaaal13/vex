import { expect, test } from "bun:test"

import { ThreadSummary } from "@vex/core/protocol/bot-socket"

import { vectorThread } from "./vector-thread"

const thread = (id: number, side: { parentId: number; forkedSeq: number } | null = null) =>
  ThreadSummary.parse({ id, side, title: null, createdAt: id, lastAt: id, approvalMode: "ask" })

test("Home keeps its selected main chat through reorder and never uses a side chat", () => {
  const main = thread(1)
  const other = thread(2)
  const side = thread(3, { parentId: 1, forkedSeq: 1 })

  expect(vectorThread([side, main], null)).toEqual(main)
  expect(vectorThread([side, other, main], main.id)).toEqual(main)
  expect(vectorThread([side, other], main.id)).toEqual(other)
  expect(vectorThread([side], null)).toBeNull()
})
