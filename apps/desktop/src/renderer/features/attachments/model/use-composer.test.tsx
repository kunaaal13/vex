import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"
import type { AttachmentRef } from "@vex/core/attachments/schema"

import { discardDrafts } from "@/shared/lib/drafts"

import { useComposer } from "./use-composer"

const originalUpload = globalThis.XMLHttpRequest
const uploads: TestUpload[] = []

class TestUpload {
  status = 201
  response: AttachmentRef | null = null
  responseType = "json"
  upload = { addEventListener: () => {} }
  private load: (() => void) | undefined

  constructor() {
    uploads.push(this)
  }
  open() {}
  setRequestHeader() {}
  send() {}
  abort() {}
  addEventListener(type: string, listener: () => void) {
    if (type === "load") this.load = listener
  }
  finish(name: string) {
    this.response = { id: crypto.randomUUID(), name, mime: "text/plain", size: 1 }
    this.load?.()
  }
}

afterEach(() => {
  cleanup()
  uploads.length = 0
  discardDrafts("a")
  Object.assign(globalThis, { XMLHttpRequest: originalUpload })
})

test("an attachment set in one chat cannot reach a send in another", async () => {
  Object.assign(globalThis, { XMLHttpRequest: TestUpload })
  const sent: AttachmentRef[][] = []

  const { result, rerender } = renderHook(
    ({ conversation }) =>
      useComposer({
        userId: "a",
        key: conversation,
        send: async (_text, attachments) => {
          sent.push([...attachments])
        },
      }),
    { initialProps: { conversation: "bot:1:1" } },
  )

  act(() => result.current.files.add([new File(["secret"], "private.txt", { type: "text/plain" })]))
  await act(async () => {
    uploads[0]!.finish("private.txt")
  })
  expect(result.current.files.refs.map((ref) => ref.name)).toEqual(["private.txt"])

  rerender({ conversation: "bot:1:2" })
  expect(result.current.files.items).toEqual([])
  expect(result.current.files.refs).toEqual([])

  act(() => result.current.setDraft("hello"))
  await act(async () => {
    expect(await result.current.submit()).toBe(true)
  })
  expect(sent).toEqual([[]])
})
