import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { DesktopQuitAnswer, DesktopQuitRequest } from "@vex/core/protocol/desktop"

import { QuitConfirmation } from "./quit-confirmation"

/** The bridge the page reads; a browser has none of it. */
const original = Object.getOwnPropertyDescriptor(window, "kriyabotDesktop")

const answers: DesktopQuitAnswer[] = []

/** What Settings would have been told about asking before quitting. */
const askChanges: boolean[] = []

/** Sends the app's quit question while the page is mounted; set once the page listens. */
let askFromApp: (request: DesktopQuitRequest) => void = () => {
  throw new Error("The page is not listening for a quit")
}

/** Two turns running, as the runner reports them. */
const running = [
  { id: "turn-1", text: "Tidy the settings page", startedAt: Date.now() - 5000 },
  { id: "turn-2", text: "Review the diff", startedAt: Date.now() - 65_000 },
]

/** The question the app sends. */
const question = { id: "quit-1", count: running.length, turns: running }

/** The page's half of the quit question: the app sends one, the page answers through `answers`. */
function stubBridge(pending: DesktopQuitRequest | null = null): void {
  Object.defineProperty(window, "kriyabotDesktop", {
    configurable: true,
    value: {
      quit: {
        pending: async () => pending,
        onRequest: (listener: (request: DesktopQuitRequest) => void) => {
          askFromApp = listener

          return () => {}
        },
        onWithdrawn: () => () => {},
        answer: async (answer: DesktopQuitAnswer) => {
          answers.push(answer)

          return true
        },
        asks: async () => true,
        setAsks: async (asks: boolean) => {
          askChanges.push(asks)
        },
      },
    },
  })
}

afterEach(() => {
  cleanup()
  answers.length = 0
  askChanges.length = 0

  if (original) Object.defineProperty(window, "kriyabotDesktop", original)
  else Reflect.deleteProperty(window, "kriyabotDesktop")
})

/** Renders the question and sends one from the app, as quitting does. */
async function askAbout(turns: DesktopQuitRequest["turns"]): Promise<void> {
  render(<QuitConfirmation />)

  askFromApp({ id: "quit-1", count: turns.length, turns })

  await screen.findByRole("dialog")
}

test("an idle quit offers the quiet toggle and keeps Quit ready for Return", async () => {
  stubBridge()
  await askAbout([])

  fireEvent.click(
    screen.getByRole("switch", { name: "Quit without asking while no bot is running" }),
  )

  await waitFor(() => expect(askChanges).toEqual([false]))
})

test("an idle quit asks, with Quit ready for Return", async () => {
  stubBridge()
  await askAbout([])

  expect(screen.getByRole("heading", { name: "Quit Vex? This computer disconnects" })).toBeDefined()
  expect(answers).toEqual([])

  // Initial focus announces the static question, rather than ringing the popup perimeter.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading")))
  expect(screen.getByRole("dialog").className).not.toContain("focus-ring-inset")
  expect(screen.getByRole("dialog").className).toContain("shadow-none")
})

test("running turns are named, counted, and timed beside a working mark", async () => {
  // Start times are taken here, not at file load, so a slow run cannot turn "5s" into "6s".
  const now = Date.now()

  stubBridge()
  await askAbout([
    { id: "turn-1", text: "Tidy the settings page", startedAt: now - 5000 },
    { id: "turn-2", text: "Review the diff", startedAt: now - 65_000 },
  ])

  expect(screen.getByRole("heading", { name: "Quit Vex? 2 turns are running" })).toBeDefined()
  expect(screen.getByText("Tidy the settings page")).toBeDefined()
  expect(screen.getByText("Review the diff")).toBeDefined()
  expect(screen.getByText("5s")).toBeDefined()
  expect(screen.getByText("1m 5s")).toBeDefined()
})

test("Return quits, without a button carrying the focus ring", async () => {
  stubBridge()
  await askAbout(running)

  expect(document.activeElement).not.toBe(screen.getByRole("button", { name: /Quit Anyway/ }))

  fireEvent.keyDown(screen.getByRole("heading"), { key: "Enter" })

  await waitFor(() => expect(answers).toEqual([{ id: "quit-1", quit: true }]))
})

test("Keep Running leaves the app alone", async () => {
  stubBridge()
  await askAbout(running)

  fireEvent.click(screen.getByRole("button", { name: /Keep Running/ }))

  await waitFor(() => expect(answers).toEqual([{ id: "quit-1", quit: false }]))
})

test("Quit Anyway quits, and the dialog holds while it does", async () => {
  stubBridge()
  await askAbout(running)

  fireEvent.click(screen.getByRole("button", { name: /Quit Anyway/ }))

  await waitFor(() => expect(answers).toEqual([{ id: "quit-1", quit: true }]))
  // The answer leaves the component before its own re-render lands, so the held button is waited
  // for rather than read once.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Quitting/ })).toHaveProperty("disabled", true),
  )
})

test("Escape keeps the app running", async () => {
  stubBridge()
  await askAbout(running)

  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

  await waitFor(() => expect(answers).toEqual([{ id: "quit-1", quit: false }]))
})

test("one turn reads as one", async () => {
  stubBridge()
  await askAbout([running[0] ?? { id: "turn-0", text: "", startedAt: 0 }])

  expect(screen.getByRole("heading", { name: "Quit Vex? A turn is running" })).toBeDefined()
})

test("more turns than the list holds are counted, not dropped", async () => {
  stubBridge()
  const many = Array.from({ length: 6 }, (_, index) => ({
    id: `turn-${index}`,
    text: `Turn ${index}`,
    startedAt: Date.now(),
  }))

  render(<QuitConfirmation />)
  askFromApp({ id: "quit-1", count: 9, turns: many })
  await screen.findByRole("dialog")

  expect(screen.getByText("and 5 more")).toBeDefined()
  expect(screen.queryByRole("switch")).toBeNull()
})

test("a question sent while the page was loading is still asked", async () => {
  stubBridge(question)

  render(<QuitConfirmation />)

  expect(
    await screen.findByRole("heading", { name: "Quit Vex? 2 turns are running" }),
  ).toBeDefined()
})

test("a page outside the app asks nothing", () => {
  Reflect.deleteProperty(window, "kriyabotDesktop")

  render(<QuitConfirmation />)

  expect(screen.queryByRole("dialog")).toBeNull()
})

test("Return on the quiet switch toggles it instead of quitting", async () => {
  stubBridge()
  await askAbout([])

  const quiet = screen.getByRole("switch", { name: "Quit without asking while no bot is running" })

  fireEvent.keyDown(quiet, { key: "Enter" })

  expect(answers).toEqual([])
})

test("a question delivered again after it was answered does not come back", async () => {
  let deliver: (request: DesktopQuitRequest | null) => void = () => {}

  stubBridge()

  Object.defineProperty(window, "kriyabotDesktop", {
    configurable: true,
    value: {
      quit: {
        pending: () => new Promise<DesktopQuitRequest | null>((resolve) => (deliver = resolve)),
        onRequest: (listener: (request: DesktopQuitRequest) => void) => {
          askFromApp = listener

          return () => {}
        },
        onWithdrawn: () => () => {},
        answer: async (answer: DesktopQuitAnswer) => {
          answers.push(answer)

          return true
        },
        asks: async () => true,
        setAsks: async () => {},
      },
    },
  })

  render(<QuitConfirmation />)

  askFromApp(question)
  await screen.findByRole("dialog")

  fireEvent.click(screen.getByRole("button", { name: /Keep Running/ }))
  await waitFor(() => expect(answers).toEqual([{ id: "quit-1", quit: false }]))

  // The pull that started before the answer lands afterwards, and must not reopen the question.
  deliver(question)

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
})
