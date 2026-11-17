import { expect, test } from "bun:test"

import { type ContextMenuInput, contextMenuEntries } from "./context-menu-items"

const NO_FLAGS = { canCut: false, canCopy: false, canPaste: false, canSelectAll: false }

const input = (overrides: Partial<ContextMenuInput>): ContextMenuInput => ({
  isEditable: false,
  selectionText: "",
  misspelledWord: "",
  dictionarySuggestions: [],
  linkURL: "",
  editFlags: NO_FLAGS,
  ...overrides,
})

test("contextMenuEntries offers nothing for a plain click on the page", () => {
  expect(contextMenuEntries(input({}))).toEqual([])
})

test("contextMenuEntries offers Copy for selected page text", () => {
  const entries = contextMenuEntries(
    input({ selectionText: "hello", editFlags: { ...NO_FLAGS, canCopy: true } }),
  )

  expect(entries).toEqual([{ kind: "edit", role: "copy", enabled: true }])
})

test("contextMenuEntries offers the edit commands in a text field, enabled by its flags", () => {
  const entries = contextMenuEntries(
    input({ isEditable: true, editFlags: { ...NO_FLAGS, canPaste: true, canSelectAll: true } }),
  )

  expect(entries).toEqual([
    { kind: "edit", role: "cut", enabled: false },
    { kind: "edit", role: "copy", enabled: false },
    { kind: "edit", role: "paste", enabled: true },
    { kind: "separator" },
    { kind: "edit", role: "selectAll", enabled: true },
  ])
})

test("contextMenuEntries puts spelling fixes first, at most five, then Add to dictionary", () => {
  const entries = contextMenuEntries(
    input({
      isEditable: true,
      misspelledWord: "helo",
      dictionarySuggestions: ["hello", "help", "hell", "helm", "hero", "halo"],
    }),
  )

  expect(entries.slice(0, 7)).toEqual([
    { kind: "suggestion", word: "hello" },
    { kind: "suggestion", word: "help" },
    { kind: "suggestion", word: "hell" },
    { kind: "suggestion", word: "helm" },
    { kind: "suggestion", word: "hero" },
    { kind: "add-to-dictionary", word: "helo" },
    { kind: "separator" },
  ])
})

test("contextMenuEntries says so when a misspelled word has no suggestions", () => {
  const entries = contextMenuEntries(input({ isEditable: true, misspelledWord: "qzx" }))

  expect(entries.slice(0, 2)).toEqual([
    { kind: "no-suggestions" },
    { kind: "add-to-dictionary", word: "qzx" },
  ])
})

test("contextMenuEntries offers Copy Link for web links only", () => {
  expect(contextMenuEntries(input({ linkURL: "https://example.com/a" }))).toEqual([
    { kind: "copy-link", url: "https://example.com/a" },
  ])
  expect(contextMenuEntries(input({ linkURL: "app://kriyabot/bots/1" }))).toEqual([])
  expect(contextMenuEntries(input({ linkURL: "javascript:alert(1)" }))).toEqual([])
})
