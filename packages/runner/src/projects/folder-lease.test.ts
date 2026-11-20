import { describe, expect, test } from "bun:test"

import { errorMessage } from "@vex/core/shared/errors"

import { FOLDER_CHANGE_RUNNING, FOLDER_CHANGING, FolderLeases } from "./folder-lease"

const BUSY = "A turn is still running in this folder"

/** Why `work` rejected, or null when it resolved. */
async function refusal<T>(work: Promise<T>): Promise<string | null> {
  return work.then(
    () => null,
    (cause) => errorMessage(cause, "unknown"),
  )
}

describe("FolderLeases", () => {
  test("turns share a folder, and a change is refused while any of them holds it", async () => {
    const leases = new FolderLeases()
    const first = leases.enterTurn("/work/bot")
    const second = leases.enterTurn("/work/bot/")

    expect(second.folder).toBe(first.folder)

    first.release()
    first.release()

    expect(await refusal(leases.change("/work/bot", BUSY, async () => "ran"))).toBe(BUSY)

    second.release()

    expect(await leases.change("/work/bot", BUSY, async () => "ran")).toBe("ran")
  })

  test("a change holds its folder alone until it ends, however it ends", async () => {
    const leases = new FolderLeases()
    const gate = Promise.withResolvers<void>()
    const running = leases.change("/work/./bot", BUSY, () => gate.promise)

    expect(() => leases.enterTurn("/work/bot")).toThrow(FOLDER_CHANGING)
    expect(await refusal(leases.change("/work/bot", BUSY, async () => {}))).toBe(
      FOLDER_CHANGE_RUNNING,
    )
    // Another folder is free.
    leases.enterTurn("/work/other").release()

    gate.reject(new Error("git failed"))

    expect(await refusal(running)).toBe("git failed")
    leases.enterTurn("/work/bot").release()
  })
})
