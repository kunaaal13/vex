import { afterEach, expect, test } from "bun:test"

import { cleanup, screen } from "@testing-library/react"
import { readUserError, userErrorText } from "@vex/core/chat/user-errors"

import { renderPage } from "@/tests/app-harness"

import { FailedReplyNote } from "./failed-reply"

afterEach(cleanup)

/** The note as the chat renders it for a reply whose stored text is `text`. */
async function renderFailure(text: string, ranTools = false) {
  await renderPage(() => (
    <FailedReplyNote failure={readUserError(text)} ranTools={ranTools} onRetry={() => undefined} />
  ))
}

test("a classified failure says what happened and offers its one action", async () => {
  await renderFailure(
    userErrorText({
      kind: "network",
      message: "Could not reach Claude. Try again in a moment.",
      ref: "network/http-503",
    }),
  )

  expect(screen.getByText("Could not reach Claude. Try again in a moment.")).toBeDefined()
  expect(screen.getByText("Try again")).toBeDefined()
  expect(screen.getByText("network/http-503")).toBeDefined()
})

test("an older failure with no reference still says the reply stopped and offers the way on", async () => {
  await renderFailure("The engine stopped without finishing")

  expect(screen.getByText("This reply stopped early.")).toBeDefined()
  expect(screen.getByText("Try again")).toBeDefined()
})

test("a reply that cannot be saved offers a reload, not a resend", async () => {
  await renderFailure(
    userErrorText({
      kind: "storage",
      message: "This reply could not be saved, so it may be missing after a reload.",
      ref: "storage/save",
    }),
  )

  expect(screen.getByText("Reload")).toBeDefined()
  expect(screen.queryByText("Try again")).toBeNull()
})

test("a reply that already ran tools continues instead of repeating them", async () => {
  await renderFailure(
    userErrorText({
      kind: "unknown",
      message: "The engine stopped without finishing. Try again.",
      ref: "unknown/engine-stopped",
    }),
    true,
  )

  expect(screen.getByText("Continue")).toBeDefined()
  expect(screen.queryByText("Try again")).toBeNull()
})
