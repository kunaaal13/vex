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
import { z } from "zod"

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

/** A dialog left open across a route change, as the shell's palette and sheets do. */
let modal: HTMLElement | null = null

afterEach(() => {
  cleanup()
  modal?.remove()
  modal = null
  document.title = ""
})

/** A two-screen app laid out as the shell lays it out: `RouteFocus` beside the outlet. */
async function twoScreens(initialPath = "/", loadChat?: () => Promise<void>) {
  const root = createRootRoute({
    component: () => (
      <>
        <main data-slot="sidebar-inset">
          <div data-route-view>
            <Outlet />
          </div>
        </main>
        <RouteFocus />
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
  const chat = createRoute({
    getParentRoute: () => root,
    path: "/bots/$botId",
    validateSearch: z.object({ thread: z.int().optional(), at: z.int().optional() }),
    loader: () => loadChat?.(),
    component: function ChatFixture() {
      const { thread } = chat.useSearch()

      return (
        <section data-route-focus aria-label="Scout">
          {thread !== 1 ? (
            <header>
              <nav aria-label="Chat">
                <h1>Scout</h1>
              </nav>
            </header>
          ) : null}
          <button type="button">Reply</button>
        </section>
      )
    },
  })
  const router = createRouter({
    routeTree: root.addChildren([home, inbox, bare, chat]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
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

  const heading = document.querySelector("[data-route-view] h1")

  expect(document.activeElement).toBe(heading)
  expect(heading?.textContent).toBe("Inbox")
})

test("a route change names the window after the new screen", async () => {
  const router = await twoScreens()

  await act(() => router.navigate({ to: "/inbox" }))
  await settle()

  expect(document.title).toBe("Inbox · Vex")
})

test("a screen without a heading focuses its own main, not the shell's", async () => {
  const router = await twoScreens()

  await act(() => router.navigate({ to: "/sign-up" }))
  await settle()

  expect(document.activeElement).toBe(document.querySelector("[data-route-view] main"))
  expect(document.activeElement).not.toBe(document.querySelector("[data-slot='sidebar-inset']"))
  expect(document.title).toBe("Vex")
})

test("slow chat navigation focuses the rendered chat, including thread changes", async () => {
  document.title = "Vex"

  const { promise: ready, resolve: finishLoad } = Promise.withResolvers<void>()
  const { promise: started, resolve: startLoad } = Promise.withResolvers<void>()

  const router = await twoScreens("/", () => {
    startLoad()

    return ready
  })
  let navigation: Promise<void> | undefined

  await act(async () => {
    navigation = router.navigate({
      to: "/bots/$botId",
      params: { botId: 1 },
      search: { thread: 1 },
    })
    await started
  })
  await settle()

  expect(document.title).toBe("Home · Vex")

  await act(async () => {
    finishLoad()
    await navigation
  })

  expect(document.title).toBe("Scout · Vex")
  expect(document.activeElement).toBe(document.querySelector("[data-route-focus]"))

  const reply = document.querySelector<HTMLButtonElement>("[data-route-view] button")

  reply?.focus()

  await act(() =>
    router.navigate({ to: "/bots/$botId", params: { botId: 1 }, search: { thread: 2 } }),
  )

  expect(document.activeElement).toBe(document.querySelector("[data-route-view] h1"))

  reply?.focus()

  await act(() =>
    router.navigate({ to: "/bots/$botId", params: { botId: 1 }, search: { thread: 2, at: 3 } }),
  )

  expect(document.activeElement).toBe(reply)
})

test("a route change under an open dialog leaves focus in the dialog", async () => {
  const router = await twoScreens()

  modal = document.createElement("div")
  modal.setAttribute("role", "dialog")

  const field = document.createElement("input")

  modal.appendChild(field)
  document.body.appendChild(modal)
  field.focus()

  await act(() => router.navigate({ to: "/inbox" }))
  await settle()

  expect(modal.isConnected).toBe(true)
  expect(document.activeElement).toBe(field)
})

test("a dialog closing with the route change gives focus to the new screen", async () => {
  const router = await twoScreens()

  // Base UI keeps the popup mounted through its 200 ms exit, marked with this and still holding
  // the button that was pressed, so it is in the page when the new screen arrives.
  modal = document.createElement("div")
  modal.setAttribute("role", "dialog")
  modal.setAttribute("data-ending-style", "")

  const opened = document.createElement("button")

  modal.appendChild(opened)
  document.body.appendChild(modal)
  opened.focus()

  await act(() => router.navigate({ to: "/inbox" }))
  await settle()

  expect(modal.isConnected).toBe(true)
  expect(document.activeElement).toBe(document.querySelector("[data-route-view] h1"))
})

test("a direct load titles the destination and leaves focus alone", async () => {
  document.title = "Vex"

  await twoScreens("/inbox")

  expect(document.activeElement).toBe(document.body)
  expect(document.title).toBe("Inbox · Vex")
})

test("viewTitle names the screen, then the app", () => {
  expect(viewTitle("Memory")).toBe("Memory · Vex")
  expect(viewTitle("  ")).toBe("Vex")
  expect(viewTitle(null)).toBe("Vex")
})
