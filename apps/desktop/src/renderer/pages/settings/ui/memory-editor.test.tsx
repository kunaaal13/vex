import { afterEach, expect, mock, test } from "bun:test"

import { act, cleanup, fireEvent, waitFor } from "@testing-library/react"
import { createRef, useImperativeHandle, useState } from "react"

import type { UserMemory, WriteUserMemoryResult } from "@/shared/api/user-memory"
import { renderPage } from "@/tests/app-harness"

import { MemoryEditor, type MemorySave } from "./memory-editor"

afterEach(cleanup)

/** Stands in for the shared USER.md snapshot: tests replace it the way a bot's write would. */
const setLatestRef = createRef<(next: UserMemory) => void>()

/** Replaces the snapshot from outside the tree. */
const setLatest = (next: UserMemory) => setLatestRef.current?.(next)

function Harness({ write }: { write: (input: MemorySave) => Promise<WriteUserMemoryResult> }) {
  const [latest, setMemory] = useState<UserMemory>({ body: "", updatedAt: null })

  useImperativeHandle(setLatestRef, () => setMemory, [])

  return <MemoryEditor latest={latest} write={write} publish={setMemory} />
}

async function setup(write: (input: MemorySave) => Promise<WriteUserMemoryResult>) {
  const view = await renderPage(() => <Harness write={write} />)
  const editor = () => view.getByLabelText("USER.md")
  const save = () => view.getByRole("button", { name: "Save" })

  return { ...view, editor, save }
}

test("a save names the version it replaces and becomes the new baseline", async () => {
  const write = mock(async ({ body }: MemorySave): Promise<WriteUserMemoryResult> => ({
    status: "saved",
    memory: { body, updatedAt: 10 },
  }))

  const view = await setup(write)

  fireEvent.change(view.editor(), { target: { value: "I like short answers." } })
  expect(view.getByText("Unsaved changes")).toBeTruthy()
  fireEvent.click(view.save())
  // A failed DOM-node comparison makes Bun format the whole Happy DOM tree on every retry.
  await waitFor(() => expect(view.queryByText("Unsaved changes") === null).toBe(true))
  expect(write).toHaveBeenCalledWith({ body: "I like short answers.", expectedUpdatedAt: null })
})

test("a newer USER.md replaces an unedited editor without asking", async () => {
  const view = await setup(mock())

  act(() => setLatest({ body: "Written by a bot", updatedAt: 5 }))
  expect(view.queryByText(/changed since you opened it/)).toBeNull()
  fireEvent.change(view.editor(), { target: { value: "Written by a bot, and me" } })
  expect(view.queryByText(/changed since you opened it/)).toBeNull()
})

test("a bot's write during an edit blocks Save until the latest version is loaded", async () => {
  const write = mock()
  const view = await setup(write)

  fireEvent.change(view.editor(), { target: { value: "My draft" } })
  act(() => setLatest({ body: "Written by a bot", updatedAt: 5 }))
  expect(view.getByText(/changed since you opened it/)).toBeTruthy()
  expect(view.save()).toHaveProperty("disabled", true)
  expect(view.editor()).toHaveProperty("value", "My draft")
  fireEvent.click(view.getByRole("button", { name: "Load latest version" }))
  expect(view.editor()).toHaveProperty("value", "Written by a bot")
  expect(view.queryByText(/changed since you opened it/)).toBeNull()
  expect(write).not.toHaveBeenCalled()
})

test("a save the server refuses as stale keeps the draft and offers the newer version", async () => {
  const write = mock(async (): Promise<WriteUserMemoryResult> => ({
    status: "conflict",
    memory: { body: "Written by a bot", updatedAt: 7 },
  }))

  const view = await setup(write)

  fireEvent.change(view.editor(), { target: { value: "My draft" } })
  fireEvent.click(view.save())
  await waitFor(() => expect(view.getByText(/changed since you opened it/)).toBeTruthy())
  expect(view.editor()).toHaveProperty("value", "My draft")
  expect(view.save()).toHaveProperty("disabled", true)
})
