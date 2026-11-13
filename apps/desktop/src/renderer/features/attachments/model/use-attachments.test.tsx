import { afterEach, expect, test } from "bun:test"

import type { AttachmentRef } from "@kriyabot/protocol/attachments"
import { act, cleanup, renderHook } from "@testing-library/react"

import { useAttachments } from "./use-attachments"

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
  Object.assign(globalThis, { XMLHttpRequest: originalUpload })
})

test("accepting a send removes only its attachments, keeping files added during the request", async () => {
  Object.assign(globalThis, { XMLHttpRequest: TestUpload })
  const { result } = renderHook(() => useAttachments())

  act(() => result.current.add([new File(["a"], "first.txt", { type: "text/plain" })]))
  await act(async () => {
    uploads[0]!.finish("first.txt")
  })
  const submitted = result.current.items.map((item) => item.key)
  const clearSubmitted = result.current.clear

  expect(result.current.refs.map((ref) => ref.name)).toEqual(["first.txt"])
  act(() => result.current.add([new File(["b"], "newer.txt", { type: "text/plain" })]))
  await act(async () => {
    uploads[1]!.finish("newer.txt")
  })
  act(() => clearSubmitted(submitted))
  expect(result.current.refs.map((ref) => ref.name)).toEqual(["newer.txt"])
})
