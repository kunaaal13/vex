import { expect, test } from "bun:test"

import { pickOrb } from "@vex/core/protocol/bot-avatars"

import { avatarSourceLabel } from "./new-bot-page"

test("avatarSourceLabel names each source honestly", () => {
  expect(avatarSourceLabel("byok")).toBe("AI pick · your key")
  expect(avatarSourceLabel("platform")).toBe("AI pick")
  expect(avatarSourceLabel("missing-key")).toBe("Classic pick")
  expect(avatarSourceLabel("unavailable")).toBe("Classic pick · AI unavailable")
  expect(avatarSourceLabel("no-fit")).toBe("Classic pick · no close style")
})

test("avatarSourceLabel is empty before a source is chosen", () => {
  expect(avatarSourceLabel(undefined)).toBe("")
})

test("pickOrb is stable for the same name and role", () => {
  const first = pickOrb("scout", "helps with trips", [])

  expect(pickOrb("scout", "helps with trips", [])).toEqual(first)
})

test("pickOrb gives different placeholders for different names and roles", () => {
  const first = pickOrb("scout", "helps with trips", [])
  const second = pickOrb("atlas", "writes code", [])

  expect(first).not.toEqual(second)
})
