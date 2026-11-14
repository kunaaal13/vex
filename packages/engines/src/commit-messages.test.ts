import { expect, test } from "bun:test"

import { cleanCommitMessage, commitMessagePrompt, fallbackMessage } from "./commit-messages"

test("the prompt lists the files and the diff", () => {
  const prompt = commitMessagePrompt(["src/a.ts"], "diff --git a/src/a.ts b/src/a.ts")

  expect(prompt).toContain("- src/a.ts")
  expect(prompt).toContain("diff --git")
})

test("fences, quotes and labels go; the body stays", () => {
  const raw = '```\n"fix(api): stop a crash on empty input"\n\nThe parser read past the end.\n```'

  expect(cleanCommitMessage(raw, ["a.ts"])).toBe(
    "fix(api): stop a crash on empty input\n\nThe parser read past the end.",
  )
  expect(cleanCommitMessage("Commit message: feat: add x", [])).toBe("feat: add x")
})

test("an empty answer falls back to the files", () => {
  expect(cleanCommitMessage("  \n", ["src/a.ts", "b.ts", "c.ts"])).toBe(
    "Update a.ts, b.ts and 1 more",
  )
  expect(fallbackMessage(["a.ts"])).toBe("Update a.ts")
  expect(fallbackMessage([])).toBe("Update files")
})

test("a long subject is cut", () => {
  expect(cleanCommitMessage("x".repeat(100), []).length).toBe(72)
})
