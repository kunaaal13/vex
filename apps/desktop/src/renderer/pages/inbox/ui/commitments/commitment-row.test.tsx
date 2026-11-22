import { afterEach, expect, mock, test } from "bun:test"

import { cleanup, fireEvent, render } from "@testing-library/react"
import { Commitment } from "@vex/core/commitments/schema"

import { CommitmentRow } from "./commitment-row"

afterEach(cleanup)

const item = Commitment.parse({
  id: "8c6f5b2e-2f4e-4a8e-9d6a-1b2c3d4e5f60",
  botId: 1,
  threadId: 1,
  title: "Refund arrives",
  condition: "The refund shows on the card statement",
  status: "open",
  waitingOn: "user",
  note: "Confirm the bank statement",
  evidence: "",
  revision: 3,
  createdAt: 0,
  updatedAt: 0,
})

test("compact commitment row retains context, state and its detail action", () => {
  const onOpen = mock()
  const view = render(<CommitmentRow item={item} bot={undefined} onOpen={onOpen} />)

  expect(view.getByText("Refund arrives")).toBeTruthy()
  expect(view.getByText("Needs you")).toBeTruthy()
  expect(view.getByText(/Confirm the bank statement/)).toBeTruthy()
  expect(view.queryByText("View details")).toBeNull()
  fireEvent.click(view.getByRole("button"))
  expect(onOpen).toHaveBeenCalledTimes(1)
})
