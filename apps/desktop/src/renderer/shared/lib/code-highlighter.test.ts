import { expect, test } from "bun:test"

import { hasHighlightTheme, loadHighlighter } from "./code-highlighter"
import { CODE_THEMES } from "./code-theme"

test("every code theme names highlighter themes that exist", () => {
  const names = Object.values(CODE_THEMES).flatMap((theme) => [theme.light, theme.dark])

  expect(names.filter((name) => !hasHighlightTheme(name))).toEqual([])
})

test("the highlighter colours code for both schemes", async () => {
  const plugin = await loadHighlighter("pierre")
  const html = plugin?.highlight({
    code: "const a = 1\n",
    language: "ts",
    meta: "",
    isIncomplete: false,
  })

  expect(html).toContain("light-dark(")
})
