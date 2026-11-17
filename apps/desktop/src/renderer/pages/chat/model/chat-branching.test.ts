import { expect, test } from "bun:test"

import { createChatDrafts } from "./chat-branching"

test("editing the first turn creates a fresh chat with its draft before returning the destination", async () => {
  const created = Promise.withResolvers<{ id: number }>()
  const drafts = new Map<number, string>()
  const workflow = createChatDrafts({
    create: () => created.promise,
    branch: async () => {
      throw new Error("The first turn has no parent to branch from")
    },
    saveDraft: (threadId, text) => drafts.set(threadId, text),
  })
  const pending = workflow.edit({ turnId: 1, text: "Revise this" }, 1, false)

  expect(drafts.size).toBe(0)
  created.resolve({ id: 42 })
  expect(await pending).toEqual({ id: 42 })
  expect(drafts.get(42)).toBe("Revise this")
})

test("starting fresh stores the text in the new chat without changing the source draft", async () => {
  const drafts = new Map([[1, "Keep my source draft"]])
  const workflow = createChatDrafts({
    create: async () => ({ id: 42 }),
    branch: async () => {
      throw new Error("Starting fresh must not branch")
    },
    saveDraft: (threadId, text) => drafts.set(threadId, text),
  })

  expect(await workflow.startFresh("Carry this text")).toEqual({ id: 42 })
  expect(drafts.get(42)).toBe("Carry this text")
  expect(drafts.get(1)).toBe("Keep my source draft")
})

test.each([
  { firstTurnId: 1, hasEarlier: false },
  { firstTurnId: 5, hasEarlier: true },
])("editing turn 5 preserves earlier context (%j)", async ({ firstTurnId, hasEarlier }) => {
  const drafts = new Map<number, string>()
  const cuts: number[] = []
  const workflow = createChatDrafts({
    create: async () => {
      throw new Error("Earlier context must be preserved")
    },
    branch: async (throughTurnId) => {
      cuts.push(throughTurnId)

      return { id: 42 }
    },
    saveDraft: (threadId, text) => drafts.set(threadId, text),
  })

  expect(await workflow.edit({ turnId: 5, text: "Edited" }, firstTurnId, hasEarlier)).toEqual({
    id: 42,
  })
  expect(cuts).toEqual([4])
  expect(drafts.get(42)).toBe("Edited")
})

test("failed creation and branching leave the source draft intact", () => {
  const drafts = new Map([[1, "Keep me"]])
  const workflow = createChatDrafts({
    create: async () => {
      throw new Error("Create failed")
    },
    branch: async () => {
      throw new Error("Branch failed")
    },
    saveDraft: (threadId, text) => drafts.set(threadId, text),
  })

  expect(workflow.startFresh("Keep me")).rejects.toThrow("Create failed")
  expect(workflow.edit({ turnId: 1, text: "Edit" }, 1, false)).rejects.toThrow("Create failed")
  expect(workflow.edit({ turnId: 5, text: "Edit" }, 1, false)).rejects.toThrow("Branch failed")
  expect([...drafts]).toEqual([[1, "Keep me"]])
})
