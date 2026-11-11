import "../../../tests/browser"
import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"

import { discardDrafts, readDraft, saveDraft } from "../lib/drafts"
import { useMessageDraft } from "./use-message-draft"

const key = "bot:1:1"

afterEach(() => {
  cleanup()
  discardDrafts("a")
  discardDrafts("b")
})

test("identical resource IDs cannot cross account boundaries; teardown erases only one account", () => {
  saveDraft("a", key, "private A")
  saveDraft("b", key, "private B")
  expect(readDraft("a", key)).toBe("private A")
  expect(readDraft("b", key)).toBe("private B")
  discardDrafts("a")
  expect(readDraft("a", key)).toBe("")
  expect(readDraft("b", key)).toBe("private B")
})

test("failed sends preserve text and retry with the same client ID", async () => {
  const ids: string[] = []

  const { result } = renderHook(() =>
    useMessageDraft("a", key, async (_text, _files, clientId) => {
      ids.push(clientId)

      if (ids.length === 1) throw new Error("Offline")
    }),
  )

  act(() => result.current.setDraft("keep me"))
  await act(async () => {
    expect(await result.current.submit([])).toBe(false)
  })
  expect(result.current.draft).toBe("keep me")
  expect(result.current.error).toBe("Offline")
  expect(readDraft("a", key)).toBe("keep me")
  await act(async () => {
    expect(await result.current.submit([])).toBe(true)
  })
  expect(ids[0]).toBe(ids[1])
  expect(result.current.error).toBeNull()
  expect(result.current.draft).toBe("")
  expect(readDraft("a", key)).toBe("")
})

test("acceptance cannot erase newer typing, and duplicate submit is blocked synchronously", async () => {
  const done = Promise.withResolvers<void>()

  const { result } = renderHook(() => useMessageDraft("a", key, () => done.promise))

  let sending: Promise<boolean>

  act(() => result.current.setDraft("first"))
  act(() => {
    sending = result.current.submit([])
  })
  expect(result.current.pending).toBe(true)
  await act(async () => {
    expect(await result.current.submit([])).toBe(false)
  })
  act(() => result.current.setDraft("newer"))
  await act(async () => {
    done.resolve()
    await sending
  })
  expect(result.current.draft).toBe("newer")
  expect(readDraft("a", key)).toBe("newer")
})

test("a late send after account teardown cannot resurrect or erase private drafts", async () => {
  const done = Promise.withResolvers<void>()

  const { result, unmount } = renderHook(() => useMessageDraft("a", key, () => done.promise))

  let sending: Promise<boolean>

  act(() => result.current.setDraft("private"))
  act(() => {
    sending = result.current.submit([])
  })
  unmount()
  discardDrafts("a")
  await act(async () => {
    done.resolve()
    expect(await sending).toBe(false)
  })
  expect(readDraft("a", key)).toBe("")
})

test("switching conversations loads that draft, retires the old send and never reuses its client ID", async () => {
  const ids: string[] = []

  const first = Promise.withResolvers<void>()

  saveDraft("a", "bot:1:2", "same")

  const { result, rerender } = renderHook(
    ({ conversation }) =>
      useMessageDraft("a", conversation, (_text, _files, clientId) => {
        ids.push(clientId)

        return ids.length === 1 ? first.promise : Promise.resolve()
      }),
    { initialProps: { conversation: key } },
  )

  act(() => result.current.setDraft("same"))

  let sending: Promise<boolean>

  act(() => {
    sending = result.current.submit([])
  })
  rerender({ conversation: "bot:1:2" })
  expect(result.current.draft).toBe("same")
  expect(result.current.pending).toBe(false)
  await act(async () => {
    expect(await result.current.submit([])).toBe(true)
  })
  expect(ids[1]).not.toBe(ids[0])
  await act(async () => {
    first.resolve()
    expect(await sending).toBe(false)
  })
  expect(readDraft("a", key)).toBe("same")
})
