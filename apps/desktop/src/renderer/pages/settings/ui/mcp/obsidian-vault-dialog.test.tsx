import { afterEach, expect, mock, test } from "bun:test"

import { cleanup, fireEvent, waitFor } from "@testing-library/react"
import type { ObsidianVault } from "@vex/core/plugins/obsidian"

import { renderPage } from "@/tests/app-harness"

import { ConnectVaultDialog, EditVaultDialog } from "./obsidian-vault-dialog"

afterEach(cleanup)

const vault: ObsidianVault = {
  id: 1,
  name: "Notes",
  path: "/Users/me/Notes",
  runnerId: "computer",
  botIds: [1],
  writable: false,
}

test("connecting without an eligible computer stays disabled and explains recovery", async () => {
  const connect = mock(async () => undefined)
  const view = await renderPage(() => (
    <ConnectVaultDialog open runners={[]} bots={[]} onClose={() => undefined} onConnect={connect} />
  ))

  expect(view.getByRole("button", { name: /^Connect$/ })).toHaveProperty("disabled", true)
  expect(view.getByText(/No online computer has the Obsidian runner/)).toBeTruthy()
  expect(connect).not.toHaveBeenCalled()
})

test("managing a vault preserves read-only grants until the owner changes them", async () => {
  const save = mock(async () => undefined)
  const view = await renderPage(() => (
    <EditVaultDialog
      vault={vault}
      bots={[
        { id: 1, name: "Research bot" },
        { id: 2, name: "Writing bot" },
      ]}
      onClose={() => undefined}
      onSave={save}
    />
  ))

  expect(view.getByRole("switch", { name: "Research bot" }).getAttribute("aria-checked")).toBe(
    "true",
  )
  expect(view.getByRole("switch", { name: "Writing bot" }).getAttribute("aria-checked")).toBe(
    "false",
  )
  expect(view.getByRole("switch", { name: "Allow writes" }).getAttribute("aria-checked")).toBe(
    "false",
  )
  expect(view.getByText("Writes follow Vex’s approval rules.")).toBeTruthy()
  fireEvent.click(view.getByRole("button", { name: "Save access" }))

  await waitFor(() => expect(save).toHaveBeenCalledWith(1, { botIds: [1], writable: false }))
})
