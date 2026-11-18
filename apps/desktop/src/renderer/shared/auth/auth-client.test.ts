import { afterEach, expect, test } from "bun:test"

import { signOut } from "./auth-client"

const realFetch = globalThis.fetch

function answer(body: unknown, status = 200) {
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    value: async () => new Response(JSON.stringify(body), { status }),
  })
}

afterEach(() => {
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: realFetch })
})

test("a removed credential counts as signed out", async () => {
  answer({ signedOut: true })

  expect(await signOut()).toEqual({ error: null })
})

test("a session Vex does not recognise is reported, not hidden", async () => {
  answer({ signedOut: false })

  expect((await signOut()).error?.message).toBe("That session had already ended.")
})

test("a refused request leaves the session alone and says why", async () => {
  answer({ error: "Forbidden" }, 403)

  expect((await signOut()).error?.message).toBe("Vex answered 403. Try again.")
})

test("an answer that names no outcome is not a sign-out", async () => {
  answer({})

  expect((await signOut()).error?.message).toBe("Vex answered without ending the session.")
})
