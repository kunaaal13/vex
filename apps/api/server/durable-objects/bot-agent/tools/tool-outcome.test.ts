import { expect, test } from "bun:test"

import { toolOutcome } from "./tool-outcome"

test("a rejected interactive tool returns a failed outcome for the tool log", async () => {
  const outcome = await toolOutcome(async () => {
    throw new Error("Could not open the card")
  })

  expect(outcome).toEqual({ ok: false, output: "Could not open the card" })
})
