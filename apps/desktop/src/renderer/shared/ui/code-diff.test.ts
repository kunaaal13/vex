import { expect, test } from "bun:test"

import { diffOfTexts, diffStat, isProsePath } from "./code-diff"

test("a document, a prompt and a role description read as prose", () => {
  for (const path of [
    "instructions.md",
    "docs/interface.md",
    "notes.markdown",
    "pages/about.mdx",
    "NOTES.TXT",
    "README.rst",
    "guide.adoc",
  ]) {
    expect(isProsePath(path)).toBe(true)
  }
})

test("source files and extensionless names keep the code diff", () => {
  for (const path of [
    "apps/desktop/src/main.ts",
    "code-diff.tsx",
    "Makefile",
    ".gitignore",
    "packages/core/src/chat/changes.ts",
    "index.html",
  ]) {
    expect(isProsePath(path)).toBe(false)
  }
})

test("a prose diff still counts lines, so the panel's stats do not move", () => {
  const stat = diffStat(
    diffOfTexts(
      "notes.md",
      "The quick brown fox.\nIt sleeps.\n",
      "The quick red fox.\nIt sleeps.\n",
    ),
  )

  expect(stat).toEqual({ added: 1, removed: 1 })
})

test("a prose file that only gained a paragraph counts the paragraph's lines", () => {
  const stat = diffStat(diffOfTexts("notes.md", "First.\n", "First.\n\nSecond.\n"))

  expect(stat).toEqual({ added: 2, removed: 0 })
})
