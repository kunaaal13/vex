import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test"

import { act, cleanup, fireEvent } from "@testing-library/react"

import { renderPage } from "@/tests/app-harness"

const HANDOFF_KEY = "vex-google-handoff"
const HANDOFF_TIME_KEY = "vex-google-handoff-time"
const HANDOFF_VERIFIER_KEY = "vex-google-handoff-verifier"
const HANDOFF_WAIT_MS = 10 * 60_000

let challengeCalls: number
let nonceCalls: number
let challengeVerifier: string | undefined
let answerChallenge: ((value: string | null) => void) | undefined

const open = mock((_url: string, _target: string) => null as unknown as Window)

void mock.module("@/shared/auth/auth-client", () => ({
  collectHandoff: async () => null,
  finishGoogleSignIn: async () => ({ error: null }),
  handoffChallenge: (verifier: string) => {
    challengeCalls++
    challengeVerifier = verifier

    return new Promise<string | null>((resolve) => {
      answerChallenge = resolve
    })
  },
  newHandoffNonce: () => `nonce-${++nonceCalls}`,
  signIn: async () => ({ error: null }),
}))

const { SignInPage } = await import("./sign-in-page")

type View = Awaited<ReturnType<typeof renderPage>>

const clickGoogle = (view: View) =>
  fireEvent.click(view.getByRole("button", { name: /Continue with Google/i }))

async function renderSignIn() {
  return renderPage(() => <SignInPage redirectTo={undefined} />)
}

beforeEach(() => {
  challengeCalls = 0
  nonceCalls = 0
  challengeVerifier = undefined
  answerChallenge = undefined
  open.mockClear()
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

afterEach(cleanup)

test("a double click starts only one Google flow and keeps its verifier binding", async () => {
  const view = await renderSignIn()
  const google = view.getByRole("button", { name: /Continue with Google/i })

  fireEvent.click(google)
  fireEvent.click(google)

  expect(challengeCalls).toBe(1)

  await act(async () => answerChallenge?.("challenge-1"))

  expect(open).toHaveBeenCalledTimes(1)
  expect(open.mock.calls[0]?.[0]).toContain("handoff=nonce-2")
  expect(open.mock.calls[0]?.[0]).toContain("challenge=challenge-1")
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBe("nonce-2")
  expect(challengeVerifier).toBe("nonce-1")
  expect(sessionStorage.getItem(HANDOFF_VERIFIER_KEY)).toBe("nonce-1")
})

test("cancel clears the handoff and a retry starts a fresh flow", async () => {
  const view = await renderSignIn()

  clickGoogle(view)
  await act(async () => answerChallenge?.("challenge-1"))
  expect(view.getByText("Waiting for Google…")).toBeDefined()

  fireEvent.click(view.getByRole("button", { name: "Cancel" }))

  expect(view.queryByText("Waiting for Google…")).toBeNull()
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull()
  expect(sessionStorage.getItem(HANDOFF_TIME_KEY)).toBeNull()
  expect(sessionStorage.getItem(HANDOFF_VERIFIER_KEY)).toBeNull()

  clickGoogle(view)
  expect(challengeCalls).toBe(2)

  await act(async () => answerChallenge?.("challenge-2"))

  expect(open).toHaveBeenCalledTimes(2)
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBe("nonce-4")
})

test("cancelling a pending challenge retires it, and a later retry still works", async () => {
  const view = await renderSignIn()

  clickGoogle(view)
  expect(view.getByText("Waiting for Google…")).toBeDefined()

  fireEvent.click(view.getByRole("button", { name: "Cancel" }))

  expect(view.queryByText("Waiting for Google…")).toBeNull()
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull()

  // The cancelled flow's challenge resolves after cancel: it must not write state or open a browser.
  await act(async () => answerChallenge?.("challenge-1"))

  expect(open).not.toHaveBeenCalled()
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull()
  expect(sessionStorage.getItem(HANDOFF_TIME_KEY)).toBeNull()
  expect(sessionStorage.getItem(HANDOFF_VERIFIER_KEY)).toBeNull()

  clickGoogle(view)
  expect(challengeCalls).toBe(2)

  await act(async () => answerChallenge?.("challenge-2"))

  expect(open).toHaveBeenCalledTimes(1)
  expect(sessionStorage.getItem(HANDOFF_KEY)).toBe("nonce-3")
  expect(challengeVerifier).toBe("nonce-2")
})

test("a challenge resolving after the timeout writes no state and opens no browser", async () => {
  const view = await renderSignIn()

  jest.useFakeTimers()

  try {
    clickGoogle(view)
    expect(view.getByText("Waiting for Google…")).toBeDefined()

    await act(async () => jest.advanceTimersByTime(HANDOFF_WAIT_MS))

    expect(view.queryByText("Waiting for Google…")).toBeNull()

    await act(async () => answerChallenge?.("challenge-1"))

    expect(open).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull()
    expect(sessionStorage.getItem(HANDOFF_TIME_KEY)).toBeNull()
    expect(sessionStorage.getItem(HANDOFF_VERIFIER_KEY)).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})

test("a failed challenge can be retried", async () => {
  const view = await renderSignIn()

  clickGoogle(view)
  await act(async () => answerChallenge?.(null))

  expect(view.getByRole("alert").textContent).toBe("Google sign-in is unavailable. Try again.")
  expect(view.queryByText("Waiting for Google…")).toBeNull()
  expect(open).not.toHaveBeenCalled()

  clickGoogle(view)
  expect(challengeCalls).toBe(2)
})
