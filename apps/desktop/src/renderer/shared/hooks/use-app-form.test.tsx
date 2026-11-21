import { afterEach, expect, mock, test } from "bun:test"

import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react"
import { z } from "zod"

import { useAppForm } from "./use-app-form"

afterEach(cleanup)

function Profile({ onSubmit }: { onSubmit: (value: { name: string; bio: string }) => void }) {
  const form = useAppForm({
    defaultValues: { name: "", bio: "" },
    onSubmit: ({ value }) => onSubmit(value),
  })

  return (
    <form
      aria-label="Profile"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppField name="name" validators={{ onBlur: z.string().trim().min(1, "Add a name") }}>
        {(field) => <field.TextField label="Name" />}
      </form.AppField>
      <form.AppField name="bio">{(field) => <field.Textarea label="Bio" />}</form.AppField>
      <button type="submit">Save</button>
    </form>
  )
}

test("bound fields are labelled and describe schema errors only after blur", () => {
  const screen = render(<Profile onSubmit={() => undefined} />)
  const name = screen.getByLabelText("Name")

  expect(name.getAttribute("aria-invalid")).toBe("false")
  expect(name.getAttribute("aria-describedby")).toBeNull()
  act(() => {
    fireEvent.blur(name)
  })
  expect(name.getAttribute("aria-invalid")).toBe("true")
  // Read with the field, not announced as an alert that interrupts the next control.
  expect(screen.queryByRole("alert")).toBeNull()
  const errorId = name.getAttribute("aria-describedby") ?? ""

  expect(document.getElementById(errorId)?.textContent).toBe("Add a name")
})

test("typed values reach the submit handler from both control kinds", async () => {
  const submit = mock((_value: { name: string; bio: string }) => undefined)
  const screen = render(<Profile onSubmit={submit} />)

  act(() => {
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Scout" } })
    fireEvent.change(screen.getByLabelText("Bio"), { target: { value: "Finds things" } })
  })
  fireEvent.submit(screen.getByRole("form", { name: "Profile" }))
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  expect(submit).toHaveBeenCalledWith({ name: "Scout", bio: "Finds things" })
  expect(screen.queryByRole("alert")).toBeNull()
})
