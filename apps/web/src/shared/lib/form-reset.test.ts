import { expect, test } from "bun:test"

import { resetIfUnchanged, sameValues } from "./form-reset"

function form<T>(values: T) {
  const resets: T[] = []

  return { state: { values }, reset: (next: T) => void resets.push(next), resets }
}

test("form values compare by structure, not identity", () => {
  expect(sameValues({ tags: ["a", "b"], note: "x" }, { tags: ["a", "b"], note: "x" })).toBe(true)
  expect(sameValues({ tags: ["a"] }, { tags: ["a", "b"] })).toBe(false)
  expect(sameValues({ a: 1 }, { a: 1, b: undefined })).toBe(false)
  expect(sameValues(null, {})).toBe(false)
})

test("a save resets an unchanged draft to the saved baseline", () => {
  const submitted = { name: " Scout ", role: "" }
  const editor = form({ ...submitted })

  expect(resetIfUnchanged(editor, submitted, { name: "Scout", role: "" })).toBe(true)
  expect(editor.resets).toEqual([{ name: "Scout", role: "" }])
})

test("text typed while the save ran stays an unsaved draft", () => {
  const editor = form({ body: "typed later" })

  expect(resetIfUnchanged(editor, { body: "submitted" })).toBe(false)
  expect(editor.resets).toEqual([])
})
