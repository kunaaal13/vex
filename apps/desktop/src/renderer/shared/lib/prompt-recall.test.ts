import { expect, test } from "bun:test"

import { type RecallState, recallHistory, recallStep } from "./prompt-recall"

const history = ["third", "second", "first"]

test("history is the user's prompts, newest first, without repeats in a row", () => {
  const messages = [
    { role: "user" as const, text: "first" },
    { role: "assistant" as const, text: "reply" },
    { role: "user" as const, text: "  " },
    { role: "user" as const, text: "again" },
    { role: "user" as const, text: "again " },
    { role: "assistant" as const, text: "reply" },
  ]

  expect(recallHistory(messages)).toEqual(["again", "first"])
})

test("ArrowUp walks back from an empty composer and ArrowDown returns to the empty draft", () => {
  const first = recallStep(history, null, "", "older")

  expect(first).toEqual({ state: { index: 0, shown: "third" }, text: "third" })

  const second = recallStep(history, first?.state ?? null, "third", "older")

  expect(second?.text).toBe("second")

  const back = recallStep(history, second?.state ?? null, "second", "newer")

  expect(back?.text).toBe("third")

  expect(recallStep(history, back?.state ?? null, "third", "newer")).toEqual({
    state: null,
    text: "",
  })
})

test("the oldest prompt stays put", () => {
  const oldest: RecallState = { index: 2, shown: "first" }

  expect(recallStep(history, oldest, "first", "older")).toEqual({ state: oldest, text: "first" })
})

test("typed or edited text keeps the arrows for the caret", () => {
  expect(recallStep(history, null, "half typed", "older")).toBeNull()
  expect(recallStep(history, { index: 0, shown: "third" }, "third, edited", "older")).toBeNull()
  expect(recallStep(history, null, "", "newer")).toBeNull()
  expect(recallStep([], null, "", "older")).toBeNull()
})
