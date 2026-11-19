import { afterEach, expect, test } from "bun:test"

import { cleanup, screen } from "@testing-library/react"
import { SessionExpiredError } from "@vex/core/shared/failure"

import { renderPage } from "@/tests/app-harness"

import { RootError } from "./__root"

afterEach(cleanup)

test("a page that cannot load says so without the driver's words", async () => {
  await renderPage(() => (
    <RootError
      error={new Error("D1_ERROR: no such table: user -- at /Users/user/vex/x.ts:1")}
      reset={() => undefined}
    />
  ))

  expect(screen.getByText("This page could not load")).toBeDefined()
  expect(screen.getByText("This page could not load. Try again.")).toBeDefined()
  expect(screen.queryByText(/D1_ERROR/)).toBeNull()
  expect(screen.getByText("Try again")).toBeDefined()
  expect(screen.getByText("Reload the app")).toBeDefined()
})

test("a page that lost its session points at signing in", async () => {
  await renderPage(() => (
    <RootError error={new SessionExpiredError("/settings/people")} reset={() => undefined} />
  ))

  expect(screen.getByText("Your session ended")).toBeDefined()
  const href = screen.getByRole("link", { name: "Sign in" }).getAttribute("href") ?? ""

  expect(new URL(href, "https://vex.test").searchParams.get("redirect")).toBe("/settings/people")
  expect(screen.queryByText("Try again")).toBeNull()
})

test("a dropped connection names Vex as unreachable", async () => {
  await renderPage(() => (
    <RootError error={new Error("TypeError: fetch failed")} reset={() => undefined} />
  ))

  expect(
    screen.getByText("Could not reach Vex. Check your connection, then try again."),
  ).toBeDefined()
})
