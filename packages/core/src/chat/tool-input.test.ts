import { expect, test } from "bun:test"

import { loggedInput } from "./tool-input"

test("HTML log inputs keep UTF-8 byte size without changing the original", () => {
  const input = { html: "é", title: "Chart" }

  expect(loggedInput("render_html", input)).toEqual({ html: "(2 B of HTML)", title: "Chart" })
  expect(loggedInput("html_preview", { html: 7 })).toEqual({ html: "(0 B of HTML)" })
  expect(input.html).toBe("é")
  expect(loggedInput("other", input)).toBe(input)
  expect(loggedInput("render_html", null)).toBeNull()
  const absent = { title: "Chart" }

  expect(loggedInput("render_html", absent)).toBe(absent)
})
