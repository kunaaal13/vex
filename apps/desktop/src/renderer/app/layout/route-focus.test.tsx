import { afterEach, expect, test } from "bun:test"

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, cleanup, render } from "@testing-library/react"

import { RouteFocus, viewTitle } from "./route-focus"

/** The frame a route change's focus move lands on. */
function frame() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

/** Lets the frames a route change needs run, then the commit that follows them. */
async function settle() {
  await frame()
  await frame()
  await frame()
}

afterEach(() => {
  cleanup()
  document.title = ""
})

/** A two-screen app with `RouteFocus` beside the outlet, as the shell mounts it. */
async function twoScreens() {
  const root = createRootRoute({
    component: () => (
      <>
        <RouteFocus />
        <Outlet />
      </>
    ),
  })
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => (
      <main>
        <h1>Home</h1>
      </main>
    ),
  })
  const inbox = createRoute({
    getParentRoute: () => root,
    path: "/inbox",
    component: () => (
      <main>
        <h1>Inbox</h1>
      </main>
    ),
  })
  const bare = createRoute({
    getParentRoute: () => root,
    path: "/sign-up",
    component: () => <main>Nothing titled here</main>,
  })
  const router = createRouter({
    routeTree: root.addChildren([home, inbox, bare]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })

  await router.load()
  render(<RouterProvider router={router} />)

  return router
}

test("a route change moves focus to the new screen's heading", async () => {
  const router = await twoScreens()

  expect(document.activeElement).toBe(document.body)

  await act(() => router.navigate({ to: "/inbox" }))
  await settle()

  const heading = document.querySelector("h1")

  expect(document.activeElement).toBe(heading)
  expect(heading?.textContent).toBe("Inbox")
})

test("a route change names the window after the new screen", async () => {
  const router = await twoScreens()

  await act(() => router.navigate({ to: "/inbox" }))
  await settle()

  expect(document.title).toBe("Inbox · Vex")
})

test("a screen without a heading focuses its main landmark and keeps the app's own title", async () => {
  const router = await twoScreens()

  await act(() => router.navigate({ to: "/sign-up" }))
  await settle()

  expect(document.activeElement).toBe(document.querySelector("main"))
  expect(document.title).toBe("Vex")
})

test("the first paint leaves focus and title alone", async () => {
  document.title = "Vex"

  await twoScreens()

  expect(document.activeElement).toBe(document.body)
  expect(document.title).toBe("Vex")
})

test("viewTitle names the screen, then the app", () => {
  expect(viewTitle("Memory")).toBe("Memory · Vex")
  expect(viewTitle("  ")).toBe("Vex")
  expect(viewTitle(null)).toBe("Vex")
})
