import { afterEach, expect, mock, test } from "bun:test"

import { cleanup, fireEvent, render } from "@testing-library/react"
import type { FormEvent } from "react"

import { showHomeSuggestions } from "../model/home-suggestions"
import { HomeSuggestions } from "./home-suggestions"

afterEach(cleanup)

test("first-use ideas fill a draft without sending", () => {
  const choose = mock()
  const send = mock((event: FormEvent) => event.preventDefault())
  const view = render(
    <form onSubmit={send}>
      <HomeSuggestions onPick={choose} />
    </form>,
  )

  expect(view.getByText("Examples")).toBeTruthy()
  expect(view.getByRole("list", { name: "Example ideas" }).querySelectorAll("li")).toHaveLength(3)
  fireEvent.click(view.getByRole("button", { name: "Watch a website" }))
  expect(choose).toHaveBeenCalledWith("Watch a website and tell me when it changes")

  expect(view.queryByText("More ideas")).toBeNull()
  expect(choose).toHaveBeenCalledTimes(1)
  expect(send).not.toHaveBeenCalled()
})

test("examples appear only for an empty first chat without attachments or an error", () => {
  const empty = { firstRun: true, messageCount: 0, draft: "", fileCount: 0, hasError: false }

  expect(showHomeSuggestions(empty)).toBe(true)
  expect(showHomeSuggestions({ ...empty, firstRun: false })).toBe(false)
  expect(showHomeSuggestions({ ...empty, messageCount: 1 })).toBe(false)
  expect(showHomeSuggestions({ ...empty, draft: "hello" })).toBe(false)
  expect(showHomeSuggestions({ ...empty, draft: "  " })).toBe(true)
  expect(showHomeSuggestions({ ...empty, fileCount: 1 })).toBe(false)
  expect(showHomeSuggestions({ ...empty, hasError: true })).toBe(false)
})
