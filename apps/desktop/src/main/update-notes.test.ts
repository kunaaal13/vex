import { expect, test } from "bun:test"

import { plainText, updateNotes } from "./update-notes"

test("plainText drops tags, decodes entities and keeps block breaks", () => {
  const html = "<h2>What&#39;s new</h2><ul><li>Faster <b>sync</b></li><li>A &amp; B</li></ul>"

  expect(plainText(html)).toBe("What's new\n• Faster sync\n• A & B")
})

test("plainText leaves no script or link markup behind", () => {
  expect(plainText('<p>See <a href="https://x.example">notes</a><script>x</script></p>')).toBe(
    "See notes",
  )
})

test("updateNotes is empty without notes", () => {
  expect(updateNotes(null)).toBe("")
  expect(updateNotes(undefined)).toBe("")
  expect(updateNotes("")).toBe("")
})

test("updateNotes lists each skipped release under its version", () => {
  const notes = updateNotes([
    { version: "0.3.0", note: "<p>Three</p>" },
    { version: "0.2.0", note: null },
    { version: "0.1.1", note: "One" },
  ])

  expect(notes).toBe("0.3.0\nThree\n\n0.1.1\nOne")
})

test("updateNotes cuts long notes short", () => {
  const notes = updateNotes("x".repeat(5000))

  expect(notes.length).toBe(1501)
  expect(notes.endsWith("…")).toBe(true)
})
