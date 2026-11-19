import { afterEach, expect, test } from "bun:test"

import { cleanup, screen } from "@testing-library/react"

import { renderPage } from "@/tests/app-harness"

import { ConnectionStrip } from "./connection-strip"

afterEach(cleanup)

test("a lost connection waits for its own reconnect and offers the turn again", async () => {
  await renderPage(() => <ConnectionStrip connection="lost" busy onRetry={() => undefined} />)

  expect(screen.getByText("Connection lost.")).toBeDefined()
  expect(screen.getByText("Retry now")).toBeDefined()
})

test("a turned-off account asks its owner, and never offers a sign-in that cannot work", async () => {
  await renderPage(() => (
    <ConnectionStrip connection="disabled" busy={false} onRetry={() => undefined} />
  ))

  expect(screen.getByText("Your account is turned off.")).toBeDefined()
  expect(screen.getByText(/Ask the owner of this Vex to turn it back on\./)).toBeDefined()
  expect(screen.queryByText("Sign in")).toBeNull()
  expect(screen.queryByText("Retry now")).toBeNull()
})
