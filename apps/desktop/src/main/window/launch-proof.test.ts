import { expect, test } from "bun:test"

import { launchProof, proveChallenge, provesLaunch } from "./launch-proof"

const KEY = "6f1d0c3a-6a0f-4c0f-9bb6-2f8f0a1f7c11"

test("a proof for this challenge under this key is accepted", () => {
  expect(provesLaunch(KEY, "challenge-one", launchProof(KEY, "challenge-one"))).toBe(true)
})

test("a proof for another challenge is refused", () => {
  const stale = launchProof(KEY, "challenge-one")

  expect(provesLaunch(KEY, "challenge-two", stale)).toBe(false)
})

test("a proof under another key is refused", () => {
  expect(provesLaunch(KEY, "challenge-one", launchProof("another-key", "challenge-one"))).toBe(
    false,
  )
})

test("a missing proof is refused", () => {
  expect(provesLaunch(KEY, "challenge-one", null)).toBe(false)
})

test("a launch with no key is refused whatever it is shown", () => {
  expect(provesLaunch(null, "challenge-one", launchProof(KEY, "challenge-one"))).toBe(false)
  expect(provesLaunch(null, "challenge-one", null)).toBe(false)
})

test("the middleware answers a challenge and stays quiet without one", () => {
  const written = new Map<string, string>()
  const sink = { setHeader: (name: string, value: string) => void written.set(name, value) }

  proveChallenge({ headers: { "x-vex-challenge": "challenge-one" } }, sink, KEY)

  expect(written.get("x-vex-proof")).toBe(launchProof(KEY, "challenge-one"))

  written.clear()
  proveChallenge({ headers: {} }, sink, KEY)

  expect(written.size).toBe(0)
})
