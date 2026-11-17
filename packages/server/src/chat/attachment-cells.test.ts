import { expect, test } from "bun:test"

import { queuedAttachments, storedViews } from "./attachment-cells"

test("stored views accept one view and ignore empty or schema-invalid cells", () => {
  expect(storedViews(null)).toEqual([])
  expect(storedViews("")).toEqual([])
  expect(storedViews("{}")).toEqual([])
  expect(storedViews('[{"title":"Chart","html":"<p>Hi</p>"}]')).toEqual([])
  expect(storedViews('{"title":"Chart","html":"<p>Hi</p>"}')).toEqual([
    { title: "Chart", html: "<p>Hi</p>" },
  ])
})

test("queued attachments preserve valid references and reject the whole invalid list", () => {
  const attachment = {
    id: "123e4567-e89b-42d3-a456-426614174000",
    name: "notes.txt",
    mime: "text/plain",
    size: 12,
  }

  expect(queuedAttachments(JSON.stringify([attachment]))).toEqual([attachment])
  expect(queuedAttachments(JSON.stringify([attachment, {}]))).toEqual([])
  expect(queuedAttachments(null)).toEqual([])
  expect(queuedAttachments("")).toEqual([])
  expect(queuedAttachments("{}")).toEqual([])
})

test("malformed JSON remains an error for both stored attachment cells", () => {
  expect(() => storedViews("{")).toThrow(SyntaxError)
  expect(() => queuedAttachments("{")).toThrow(SyntaxError)
})
