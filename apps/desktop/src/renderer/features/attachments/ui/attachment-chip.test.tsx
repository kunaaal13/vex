import { afterEach, expect, test } from "bun:test"

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

import { AttachmentChip } from "./attachment-chip"

afterEach(cleanup)

test("a failed attachment keeps its error, retry and remove actions in a compact neutral chip", async () => {
  let retries = 0
  let removals = 0

  render(
    <AttachmentChip
      name="notes.txt"
      size={120}
      mime="text/plain"
      status="failed"
      error="Connection lost"
      onRetry={() => retries++}
      onRemove={() => removals++}
    />,
  )

  expect(screen.getByText("Connection lost")).toBeDefined()
  const retry = screen.getByRole("button", { name: "Retry uploading notes.txt" })

  await act(async () => retry.focus())
  expect(document.activeElement).toBe(retry)
  fireEvent.click(retry)
  fireEvent.click(screen.getByRole("button", { name: "Remove notes.txt" }))
  expect(retries).toBe(1)
  expect(removals).toBe(1)
})

test("a sent attachment retains its download name and inset keyboard indicator", () => {
  render(
    <AttachmentChip
      name="notes.txt"
      size={120}
      mime="text/plain"
      href="/api/attachments/notes?download=1"
    />,
  )

  const download = screen.getByRole("link", { name: "Download notes.txt" })

  expect(download.getAttribute("download")).toBe("notes.txt")
  expect(download.getAttribute("href")).toBe("/api/attachments/notes?download=1")
  expect(download.classList.contains("focus-visible:focus-ring-inset")).toBe(true)
})
