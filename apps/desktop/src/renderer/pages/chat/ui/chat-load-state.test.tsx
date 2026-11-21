import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render, screen } from "@testing-library/react"

import { ChatLoadFailed, transcriptState } from "./chat-load-state"

afterEach(cleanup)

test("a chat with no messages is new only once its replay answered", () => {
  expect(transcriptState({ count: 0, replaying: true, failed: false })).toBe("loading")
  expect(transcriptState({ count: 0, replaying: false, failed: true })).toBe("failed")
  expect(transcriptState({ count: 0, replaying: false, failed: false })).toBe("empty")
  // A retry in flight after a failure reads as loading again.
  expect(transcriptState({ count: 0, replaying: true, failed: true })).toBe("loading")
  expect(transcriptState({ count: 3, replaying: true, failed: true })).toBe("transcript")
})

test("a chat that could not load says so and can try again", () => {
  let retries = 0

  render(<ChatLoadFailed message="Vex did not answer." onRetry={() => (retries += 1)} />)

  expect(screen.getByRole("alert").textContent).toContain("This chat could not load")
  fireEvent.click(screen.getByRole("button", { name: "Try again" }))
  expect(retries).toBe(1)
})
