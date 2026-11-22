import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, screen, within } from "@testing-library/react"
import type { MemoryRevision, RestoreMemoryInput } from "@vex/core/memory/history-schema"

import { renderPage } from "@/tests/app-harness"

import { MemoryHistory } from "./memory-history"

afterEach(cleanup)

const revisions: MemoryRevision[] = [
  {
    id: 2,
    path: "USER.md",
    revision: 2,
    body: "New memory",
    at: 2000,
    actor: "user",
    source: null,
    restoredFrom: null,
  },
  {
    id: 1,
    path: "USER.md",
    revision: 1,
    body: "Old memory",
    at: 1000,
    actor: "user",
    source: null,
    restoredFrom: null,
  },
]
const historyKey = ["memory-history-visual-test"]

test("version navigation retains the restore confirmation and does not restore on cancel", async () => {
  const restored: RestoreMemoryInput[] = []
  const view = await renderPage(() => (
    <MemoryHistory
      queryKey={historyKey}
      load={async () => revisions}
      restore={async (input) => {
        restored.push(input)
      }}
      onRestored={() => {}}
    />
  ))

  fireEvent.click(screen.getByRole("button", { name: "History" }))
  const versions = await screen.findByRole("list", { name: "Versions" })
  const old = within(versions).getAllByRole("button")[1]!

  expect(old.classList.contains("focus-visible:focus-ring-inset")).toBe(true)
  fireEvent.click(old)
  fireEvent.click(screen.getByRole("button", { name: "Restore this version" }))
  await screen.findByText("It is saved as a new version; nothing in the history is lost.")
  expect(restored).toEqual([])
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  expect(restored).toEqual([])
  view.client.clear()
})
