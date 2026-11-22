import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, waitFor } from "@testing-library/react"
import type { SaveRoutineInput } from "@vex/core/routines/schema"

import { renderPage } from "@/tests/app-harness"

import { initialDraft } from "../../model/routine-draft"
import { RoutineForm } from "./routine-form"

afterEach(cleanup)

test("the compact routine editor preserves unattended-work guidance and schedule policies", async () => {
  const saved: SaveRoutineInput[] = []
  let closed = false
  const initial = initialDraft({ kind: "new", preset: {} }, "UTC")

  initial.name = "Weekly summary"
  initial.prompt = "Summarise open issues"
  const view = await renderPage(() => (
    <RoutineForm
      routineId={null}
      initial={initial}
      onSave={async (input) => {
        saved.push(input)
      }}
      onClose={() => {
        closed = true
      }}
    />
  ))

  expect(view.getByText(/While you are away the bot only reads/)).toBeTruthy()
  expect(view.getByRole("button", { name: "Missed runs: skip" })).toBeTruthy()
  expect(view.getByRole("button", { name: "Usage limit: run after reset" })).toBeTruthy()

  fireEvent.click(view.getByRole("button", { name: "Check-in" }))
  fireEvent.click(view.getByRole("button", { name: "Missed runs: skip" }))
  fireEvent.click(view.getByRole("button", { name: "Usage limit: run after reset" }))
  fireEvent.click(view.getByRole("button", { name: "Create routine" }))

  await waitFor(() => expect(saved).toHaveLength(1))
  expect(saved[0]).toMatchObject({
    name: initial.name,
    prompt: initial.prompt,
    schedule: initial.schedule,
    timezone: "UTC",
    watch: null,
    checkIn: true,
    missed: "run",
    onLimit: "skip",
  })
  await waitFor(() => expect(closed).toBe(true))
})
