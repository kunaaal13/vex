import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test"

import { act, cleanup, fireEvent } from "@testing-library/react"

import { renderPage } from "@/tests/app-harness"

const HANDOFF_KEY = "vex-sign-in-handoff"
const HANDOFF_TIME_KEY = "vex-sign-in-handoff-time"
const HANDOFF_VERIFIER_KEY = "vex-sign-in-handoff-verifier"
const HANDOFF_REDIRECT_KEY = "vex-sign-in-redirect"
const HANDOFF_WAIT_MS = 10 * 60_000

let challengeCalls: number
let nonceCalls: number
let challengeVerifier: string | undefined
let answerChallenge: ((value: string | null) => void) | undefined
let collectResult: "complete" | null

const open = mock((_url: string, _target: string) => null as unknown as Window)
const browserOpen = Object.getOwnPropertyDescriptor(window, "open")
const browserBridge = Object.getOwnPropertyDescriptor(window, "kriyabotDesktop")
const browserSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage")

void mock.module("@/shared/auth/auth-client", () => ({
  collectHandoff: async () => collectResult,
  handoffChallenge: (verifier: string) => {
    challengeCalls++
    challengeVerifier = verifier

    return new Promise<string | null>((resolve) => {
      answerChallenge = resolve
    })
  },
  newHandoffNonce: () => `nonce-${++nonceCalls}`,
}))

const { SignInPage } = await import("./sign-in-page")

/** Puts a property back exactly as it was, including when it was not there at all. */
function restore(target: object, key: string, descriptor: PropertyDescriptor | undefined) {
  if (descriptor) Object.defineProperty(target, key, descriptor)
  else Reflect.deleteProperty(target, key)
}

type View = Awaited<ReturnType<typeof renderPage>>

const clickSignIn = (view: View) =>
  fireEvent.click(view.getByRole("button", { name: /Sign in with browser/i }))

async function renderSignIn(
  search: { ticket?: string; handoffNonce?: string; failedSignIn?: boolean } = {},
) {
  return renderPage(() => (
    <SignInPage
      redirectTo={undefined}
      ticket={search.ticket}
      handoffNonce={search.handoffNonce}
      failedSignIn={search.failedSignIn}
    />
  ))
}

beforeEach(() => {
  challengeCalls = 0
  answerChallenge = undefined
  collectResult = "complete"
  open.mockClear()
  // The real auth client hashes the verifier with this digest; holding it here is the only way to
  // see the page while the browser step is still outstanding.
  Object.defineProperty(crypto.subtle, "digest", {
    configurable: true,
    value: () => {
      challengeCalls++

      return new Promise<ArrayBuffer>((resolve, reject) => {
        answerChallenge = resolve
        failChallenge = reject
      })
    },
  })
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: window.sessionStorage,
  })
  sessionStorage.clear()
  Object.defineProperty(window, "open", { configurable: true, value: open })
  Object.defineProperty(window, "kriyabotDesktop", {
    configurable: true,
    value: { apiOrigin: "https://vex.example" },
  })
})

// The auth client is replaced for this file only; put it back before another file loads it.
afterEach(() => {
  cleanup()
  mock.restore()
  Object.defineProperty(window, "open", { configurable: true, value: browserOpen })
  restore(window, "kriyabotDesktop", browserBridge)
  restore(globalThis, "sessionStorage", browserSessionStorage)
})

test("the screen offers one action, says who can join, and carries no marketing links", async () => {
  const view = await renderSignIn()

  expect(view.getByRole("heading", { name: "Sign in to Vex" })).toBeDefined()
  expect(view.getAllByRole("button").map((button) => button.textContent?.trim())).toEqual([
    "Sign in with browser",
  ])
  expect(view.getByText("New to Vex? Sign up in the browser, by invite.")).toBeDefined()
  expect(view.queryByText(/tryvex/)).toBeNull()
  expect(view.queryByText("Contact")).toBeNull()
  expect(view.container.querySelector("a")).toBeNull()
})

test("a double click starts only one browser sign-in and keeps its verifier binding", async () => {
  const view = await renderSignIn()
  const button = view.getByRole("button", { name: /Sign in with browser/i })

  fireEvent.click(button)
  fireEvent.click(button)

  expect(challengeCalls).toBe(1)

  await act(async () => answerChallenge?.(DIGEST))

  const nonce = sessionStorage.getItem(HANDOFF_KEY)
  const verifier = sessionStorage.getItem(HANDOFF_VERIFIER_KEY)
  const link = open.mock.calls[0]?.[0] ?? ""

  expect(open).toHaveBeenCalledTimes(1)
  expect(nonce).toBeString()
  expect(verifier).toBeString()
  expect(nonce).not.toBe(verifier)
  expect(link).toContain(`handoff=${encodeURIComponent(nonce ?? "")}`)
  expect(link).toContain(`challenge=${CHALLENGE}`)
})

test("cancel clears the handoff and a retry starts a fresh flow", async () => {
  const view = await renderSignIn()

  clickSignIn(view)
  await act(async () => answerChallenge?.("challenge-1"))
  expect(view.getByText("Waiting for your browser…")).toBeDefined()

  fireEvent.click(view.getByRole("button", { name: "Cancel" }))

  expect(view.queryByText("Waiting for your browser…")).toBeNull()
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull()
  expect(sessionStorage.getItem(HANDOFF_TIME_KEY)).toBeNull()
  expect(sessionStorage.getItem(HANDOFF_VERIFIER_KEY)).toBeNull()

  clickSignIn(view)
  expect(challengeCalls).toBe(2)

  await act(async () => answerChallenge?.(DIGEST))

  expect(open).toHaveBeenCalledTimes(2)
  expect(sessionStorage.getItem(HANDOFF_KEY)).not.toBe(first)
})

test("a challenge resolving after cancel writes no state and opens no browser", async () => {
  const view = await renderSignIn()

  clickSignIn(view)
  expect(view.getByText("Waiting for your browser…")).toBeDefined()

  fireEvent.click(view.getByRole("button", { name: "Cancel" }))
  await act(async () => answerChallenge?.("challenge-1"))

  expect(open).not.toHaveBeenCalled()
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull()
})

test("a challenge resolving after the timeout writes no state and opens no browser", async () => {
  const view = await renderSignIn()

  jest.useFakeTimers()

  try {
    clickSignIn(view)
    await act(async () => jest.advanceTimersByTime(HANDOFF_WAIT_MS))

    expect(view.queryByText("Waiting for your browser…")).toBeNull()

    await act(async () => answerChallenge?.(DIGEST))

    expect(open).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})

test("a failed challenge can be retried", async () => {
  const view = await renderSignIn()

  clickSignIn(view)
  await act(async () => answerChallenge?.(null))

  expect(view.getByRole("alert").textContent).toBe("Sign-in is unavailable. Try again.")
  expect(view.queryByText("Waiting for your browser…")).toBeNull()

  clickSignIn(view)
  expect(challengeCalls).toBe(2)
})

test("a returned ticket is redeemed only when this app started the flow", async () => {
  const view = await renderSignIn({ ticket: "t".repeat(32), handoffNonce: "n".repeat(32) })

  await act(async () => {})

  expect(view.getByRole("alert").textContent).toBe("That sign-in was not started here. Try again.")
})

test("a ticket this app started redeems and opens the app", async () => {
  sessionStorage.setItem(HANDOFF_KEY, "n".repeat(32))
  sessionStorage.setItem(HANDOFF_TIME_KEY, String(Date.now()))
  sessionStorage.setItem(HANDOFF_VERIFIER_KEY, "v".repeat(32))
  sessionStorage.setItem(HANDOFF_REDIRECT_KEY, "/elsewhere")

  const view = await renderSignIn({ ticket: "t".repeat(32), handoffNonce: "n".repeat(32) })

  await act(async () => {})

  expect(view.getByText("Elsewhere")).toBeDefined()
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull()
})

test("an expired ticket says so and offers the button again", async () => {
  collectResult = null

  sessionStorage.setItem(HANDOFF_KEY, "n".repeat(32))
  sessionStorage.setItem(HANDOFF_TIME_KEY, String(Date.now()))
  sessionStorage.setItem(HANDOFF_VERIFIER_KEY, "v".repeat(32))

  const view = await renderSignIn({ ticket: "t".repeat(32), handoffNonce: "n".repeat(32) })

  await act(async () => {})

  expect(view.getByRole("alert").textContent).toBe("That sign-in expired. Try again.")
})

test("a failure this app started reports it and clears the attempt", async () => {
  sessionStorage.setItem(HANDOFF_KEY, "n".repeat(32))
  sessionStorage.setItem(HANDOFF_TIME_KEY, String(Date.now()))
  sessionStorage.setItem(HANDOFF_VERIFIER_KEY, "v".repeat(32))

  const view = await renderSignIn({ handoffNonce: "n".repeat(32), failedSignIn: true })

  await act(async () => {})

  expect(view.getByRole("alert").textContent).toBe("That sign-in did not finish. Try again.")
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull()
  expect(view.getByRole("button", { name: /Sign in with browser/i })).toBeDefined()
})

test("a failure carrying another attempt's nonce changes nothing", async () => {
  sessionStorage.setItem(HANDOFF_KEY, "n".repeat(32))
  sessionStorage.setItem(HANDOFF_TIME_KEY, String(Date.now()))
  sessionStorage.setItem(HANDOFF_VERIFIER_KEY, "v".repeat(32))

  const view = await renderSignIn({ handoffNonce: "m".repeat(32), failedSignIn: true })

  await act(async () => {})

  expect(view.getByRole("alert").textContent).toBe("")
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBe("n".repeat(32))
})
