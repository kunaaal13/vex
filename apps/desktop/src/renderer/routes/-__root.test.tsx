import { afterEach, expect, test } from "bun:test"

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, cleanup, render, screen } from "@testing-library/react"
import { SessionExpiredError } from "@vex/core/utils/failure"

import { RootError, RouteError } from "@/app/layout/route-error"
import { renderPage } from "@/tests/app-harness"

afterEach(cleanup)

test("a page that cannot load shows a safe error and can run its loader again", async () => {
  let failed = false
  const root = createRootRoute({ component: Outlet, errorComponent: RootError })
  const page = createRoute({
    getParentRoute: () => root,
    path: "/",
    loader: () => {
      if (failed) return

      failed = true

      throw new Error("D1_ERROR: no such table: user")
    },
    component: () => <p>Page loaded</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })

  await router.load()
  render(<RouterProvider router={router} />)

  expect(await screen.findByText("This page could not load")).toBeDefined()
  expect(screen.getByText("Try again or reload the app.")).toBeDefined()
  expect(screen.queryByText(/D1_ERROR/)).toBeNull()
  expect(screen.getByText("Reload the app")).toBeDefined()

  await act(async () => screen.getByRole("button", { name: "Try again" }).click())

  expect(await screen.findByText("Page loaded")).toBeDefined()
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

test("a page that loses its connection can try the read again", async () => {
  await renderPage(() => (
    <RootError error={new Error("TypeError: fetch failed")} reset={() => undefined} />
  ))

  expect(screen.getByText("Vex did not answer. Check your connection and try again.")).toBeDefined()
})

test("a page inside the shell fails in its own place, and trying again loads it", async () => {
  let failed = false
  const root = createRootRoute({ component: Outlet, errorComponent: RootError })
  const shell = createRoute({
    getParentRoute: () => root,
    id: "shell",
    component: () => (
      <div>
        <nav>Sidebar</nav>
        <Outlet />
      </div>
    ),
  })
  const page = createRoute({
    getParentRoute: () => shell,
    path: "/",
    loader: () => {
      if (failed) return

      failed = true

      throw new Error("Could not read the bot")
    },
    component: () => <p>Page loaded</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([shell.addChildren([page])]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    defaultErrorComponent: RouteError,
  })

  await router.load()
  render(<RouterProvider router={router} />)

  expect(await screen.findByText("This page could not load")).toBeDefined()
  expect(screen.getByText("Sidebar")).toBeDefined()

  await act(async () => screen.getByRole("button", { name: "Try again" }).click())

  expect(await screen.findByText("Page loaded")).toBeDefined()
  expect(screen.getByText("Sidebar")).toBeDefined()
})
