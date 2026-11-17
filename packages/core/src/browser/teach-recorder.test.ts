import { describe, expect, test } from "bun:test"

import { formatRecording, parseTeachEvent, RECORDER, TEACH_BINDING } from "./teach-recorder"

describe("parseTeachEvent", () => {
  test("reads a recorder report", () => {
    const json = JSON.stringify({
      t: "input",
      url: "https://example.com/form",
      at: 1,
      value: "Ada",
      el: { tag: "input", label: "Name" },
    })

    expect(parseTeachEvent(json)).toEqual({
      t: "input",
      url: "https://example.com/form",
      at: 1,
      value: "Ada",
      el: { tag: "input", label: "Name" },
    })
  })

  test("drops anything else a page sends", () => {
    expect(parseTeachEvent("not json")).toBeNull()
    expect(parseTeachEvent(JSON.stringify({ t: "keylog", url: "x", at: 1 }))).toBeNull()
  })
})

describe("formatRecording", () => {
  test("lists the pages, then numbered steps", () => {
    const text = formatRecording("file an expense", {
      pages: [{ url: "https://app.example.com/expenses", title: "Expenses" }],
      events: [
        {
          t: "click",
          url: "https://app.example.com/expenses",
          at: 1,
          el: { tag: "button", text: "New" },
        },
        {
          t: "input",
          url: "https://app.example.com/new",
          at: 2,
          value: "[hidden]",
          el: { tag: "input", name: "pin" },
        },
        { t: "submit", url: "https://app.example.com/new", at: 3, el: { tag: "form" } },
      ],
    })

    expect(text).toContain("The user showed you: file an expense")
    expect(text).toContain("- https://app.example.com/expenses (Expenses)")
    expect(text).toContain('1. clicked button "New"')
    expect(text).toContain('2. set input "pin" to "[hidden]"')
    expect(text).toContain('3. submitted form "form"')
    expect(text).toContain("skill_save")
  })

  test("says when nothing was captured", () => {
    const text = formatRecording("check the dashboard", { pages: [], events: [] })

    expect(text).toContain("- (none recorded)")
    expect(text).toContain("No clicks or typing were captured")
  })

  test("keeps only the newest steps of a long recording", () => {
    const events = Array.from({ length: 160 }, (_, at) => ({
      t: "click" as const,
      url: "https://example.com",
      at,
      el: { tag: "a", text: `link ${at}` },
    }))

    const text = formatRecording("browse", { pages: [], events })

    expect(text).toContain("(the first 10 steps were left out)")
    expect(text).toContain('1. clicked a "link 10"')
    expect(text).not.toContain('"link 9"')
  })
})

test("the recorder reports through the exposed binding and hides every field value", () => {
  expect(RECORDER).toContain(`window.${TEACH_BINDING}(`)
  expect(RECORDER).toContain('const value = toggle ? String(el.checked) : "[hidden]"')
  expect(RECORDER).not.toContain(".value")
})
