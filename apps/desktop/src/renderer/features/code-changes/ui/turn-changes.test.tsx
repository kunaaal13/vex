import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ChangedFile } from "@vex/core/engines/events"

afterEach(cleanup)

Object.assign(globalThis, { customElements: window.customElements })

const { TurnChanges } = await import("./turn-changes")

const file: ChangedFile = {
  path: "src/a-very-long-filename-that-must-not-push-review-out-of-view.ts",
  status: "modified",
  added: 3,
  removed: 1,
}

test("changed files keep review and file navigation on a wrapping opaque card", () => {
  const opened: (string | null)[] = []
  const view = render(<TurnChanges files={[file]} truncated onOpen={(path) => opened.push(path)} />)
  const card = view.container.firstElementChild

  expect(card?.classList.contains("rounded-xl")).toBe(true)
  expect(card?.classList.contains("bg-card")).toBe(true)
  expect(card?.classList.contains("ms-0")).toBe(true)
  expect(screen.getByText("· diff too large to show")).toBeDefined()
  fireEvent.click(screen.getByRole("button", { name: "Review" }))
  const row = screen
    .getByText("a-very-long-filename-that-must-not-push-review-out-of-view.ts")
    .closest("button")

  expect(row).not.toBeNull()
  row?.focus()
  expect(document.activeElement).toBe(row)
  expect(row?.classList.contains("focus-visible:focus-ring-inset")).toBe(true)

  if (row) fireEvent.click(row)

  expect(opened).toEqual([null, file.path])
})
