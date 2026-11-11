import { afterEach, expect, mock, test } from "bun:test"

import { type ChangeCommitmentInput, Commitment } from "@kriyabot/protocol/commitments"
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react"
import { createRef, useImperativeHandle, useState } from "react"

import { Dialog } from "@/shared/ui/dialog"

import { renderPage } from "../../../../../tests/app-harness"
import { CommitmentEditor } from "./commitment-editor"

afterEach(cleanup)

const OPEN: Commitment = Commitment.parse({
  id: "8c6f5b2e-2f4e-4a8e-9d6a-1b2c3d4e5f60",
  botId: 1,
  threadId: 1,
  title: "Refund arrives",
  condition: "The refund shows on the card statement",
  status: "open",
  waitingOn: "external",
  note: "Support said 5 to 7 days",
  evidence: "",
  revision: 3,
  createdAt: 0,
  updatedAt: 0,
})

/** Stands in for the live commitments list: tests replace the entry the way a broadcast would. */
const broadcastRef = createRef<(next: Commitment) => void>()

/** Replaces the snapshot from outside the tree. */
const broadcast = (next: Commitment) => broadcastRef.current?.(next)

function Harness({
  onChange,
}: {
  onChange: (input: ChangeCommitmentInput) => Promise<Commitment>
}) {
  const [current, setCurrent] = useState(OPEN)

  useImperativeHandle(broadcastRef, () => setCurrent, [])

  return (
    <Dialog open>
      <CommitmentEditor current={current} bot={undefined} onChange={onChange} />
    </Dialog>
  )
}

async function setup(onChange: (input: ChangeCommitmentInput) => Promise<Commitment>) {
  const view = await renderPage(() => <Harness onChange={onChange} />)
  const dialog = () => within(view.getByRole("dialog", { hidden: true }))
  const button = (name: string) => dialog().getByRole("button", { name, hidden: true })

  return { ...view, dialog, button }
}

test("the note starts empty, so an unedited save cannot repeat the previous update", async () => {
  const view = await setup(mock())

  expect(view.dialog().getByLabelText("Note")).toHaveProperty("value", "")
  expect(view.button("Save update")).toHaveProperty("disabled", true)
})

test("an update sends the pinned revision with only the new note", async () => {
  const onChange = mock(async (input: ChangeCommitmentInput) => ({
    ...OPEN,
    note: input.note,
    revision: OPEN.revision + 1,
  }))
  const view = await setup(onChange)

  fireEvent.change(view.dialog().getByLabelText("Note"), { target: { value: "Bank confirmed" } })
  fireEvent.click(view.button("Save update"))
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
  expect(onChange.mock.calls[0]?.[0]).toMatchObject({
    id: OPEN.id,
    revision: 3,
    action: "update",
    note: "Bank confirmed",
    evidence: "",
  })
  // The saved revision becomes the baseline and the form starts over, empty.
  await waitFor(() => expect(view.dialog().getByLabelText("Note")).toHaveProperty("value", ""))
})

test("a newer revision blocks every action until the latest version is loaded", async () => {
  const onChange = mock()
  const view = await setup(onChange)

  fireEvent.change(view.dialog().getByLabelText("Note"), { target: { value: "My draft" } })
  act(() => broadcast({ ...OPEN, note: "The bot checked again", revision: 4 }))
  expect(view.dialog().getByText(/This commitment changed/)).toBeTruthy()
  expect(view.button("Save update")).toHaveProperty("disabled", true)
  expect(view.button("Resolve")).toHaveProperty("disabled", true)
  expect(view.dialog().getByLabelText("Note")).toHaveProperty("value", "My draft")
  fireEvent.click(view.button("Load latest version"))
  expect(view.dialog().queryByText(/This commitment changed/)).toBeNull()
  expect(view.dialog().getByText("The bot checked again")).toBeTruthy()
  expect(onChange).not.toHaveBeenCalled()
})

test("a closed commitment can be reopened even when its bot was removed", async () => {
  const view = await setup(mock())

  act(() => broadcast({ ...OPEN, status: "resolved", revision: 4 }))
  fireEvent.click(view.button("Load latest version"))
  fireEvent.change(view.dialog().getByLabelText("Why reopen it?"), {
    target: { value: "It bounced" },
  })
  expect(view.button("Reopen")).toHaveProperty("disabled", false)
})
