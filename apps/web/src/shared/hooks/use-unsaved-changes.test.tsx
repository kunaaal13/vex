import { afterEach, expect, test } from "bun:test"

import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react"

import { renderPage } from "../../../tests/app-harness"
import { useUnsavedChanges } from "./use-unsaved-changes"

afterEach(cleanup)

/** Starts navigating away; a blocked navigation stays pending while the dialog asks. */
async function leave(router: { history: { push: (path: string) => void } }) {
  await act(async () => {
    router.history.push("/elsewhere")
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function Editor({ dirty }: { dirty: boolean }) {
  useUnsavedChanges(dirty)

  return <p>Editor</p>
}

test("a clean editor lets navigation through without asking", async () => {
  const { router, queryByRole } = await renderPage(() => <Editor dirty={false} />)

  await leave(router)
  expect(router.state.location.pathname).toBe("/elsewhere")
  expect(queryByRole("dialog", { hidden: true })).toBeNull()
})

test("a dirty editor asks first: keeping the draft stays, discarding leaves", async () => {
  const { router, findByRole } = await renderPage(() => <Editor dirty />)

  await leave(router)

  const keep = await findByRole("dialog", { hidden: true })

  expect(keep.textContent).toContain("Discard unsaved changes?")
  fireEvent.click(within(keep).getByRole("button", { name: "Cancel", hidden: true }))
  await waitFor(() => expect(router.state.location.pathname).toBe("/"))

  await leave(router)

  const discard = await findByRole("dialog", { hidden: true })

  fireEvent.click(within(discard).getByRole("button", { name: "Discard changes", hidden: true }))
  await waitFor(() => expect(router.state.location.pathname).toBe("/elsewhere"))
})
