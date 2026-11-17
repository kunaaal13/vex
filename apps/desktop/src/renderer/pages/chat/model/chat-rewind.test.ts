import { expect, test } from "bun:test"

import { revertBeforeRewind, type Rewind } from "./chat-rewind"

test("branching with file reversion waits for the files before dispatching the branch", async () => {
  const reverted = Promise.withResolvers<void>()
  const dropped: number[] = []
  const dispatched: Rewind[] = []
  const next: Rewind = { kind: "branch", turnId: 5 }
  const pending = revertBeforeRewind(next, {
    revertFiles: (fromTurnId) => {
      dropped.push(fromTurnId)

      return reverted.promise
    },
    rewind: (rewind) => dispatched.push(rewind),
  })

  expect(dropped).toEqual([6])
  expect(dispatched).toEqual([])
  reverted.resolve()
  await pending
  expect(dispatched).toEqual([next])
})

test("an edit reverts its own turn before dispatching the edit", async () => {
  const next: Rewind = {
    kind: "edit",
    message: {
      threadId: 1,
      turnId: 5,
      firstSeq: 9,
      lastSeq: 9,
      role: "user",
      status: "done",
      text: "Edit",
    },
  }
  const dropped: number[] = []
  const dispatched: Rewind[] = []

  await revertBeforeRewind(next, {
    revertFiles: async (fromTurnId) => {
      dropped.push(fromTurnId)
    },
    rewind: (rewind) => dispatched.push(rewind),
  })
  expect(dropped).toEqual([5])
  expect(dispatched).toEqual([next])
})

test("a failed file revert cannot dispatch a branch", () => {
  const dispatched: Rewind[] = []
  const pending = revertBeforeRewind(
    { kind: "branch", turnId: 5 },
    {
      revertFiles: async () => {
        throw new Error("Files could not be restored")
      },
      rewind: (rewind) => dispatched.push(rewind),
    },
  )

  expect(pending).rejects.toThrow("Files could not be restored")
  expect(dispatched).toEqual([])
})
