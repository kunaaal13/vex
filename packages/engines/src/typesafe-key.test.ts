import { describe, expect, test } from "bun:test"

import { avatarSourceFor, budgetPermits, previewGate, resolveTypeSafeKey } from "./typesafe-key"

const own = "ts_byok_abcdefgh"
const platform = "ts_platform_12345678"

describe("resolveTypeSafeKey", () => {
  test("the user's own key wins over the platform key", () => {
    expect(resolveTypeSafeKey(own, platform)).toEqual({ key: own, source: "byok" })
  })

  test("the platform key is used when the BYOK key is null, empty or whitespace", () => {
    expect(resolveTypeSafeKey(null, platform)).toEqual({ key: platform, source: "platform" })
    expect(resolveTypeSafeKey("", platform)).toEqual({ key: platform, source: "platform" })
    expect(resolveTypeSafeKey("   ", platform)).toEqual({ key: platform, source: "platform" })
    expect(resolveTypeSafeKey(undefined, platform)).toEqual({ key: platform, source: "platform" })
  })

  test("both absent or whitespace is missing", () => {
    expect(resolveTypeSafeKey(null, undefined)).toEqual({ key: null, source: "missing" })
    expect(resolveTypeSafeKey("", "")).toEqual({ key: null, source: "missing" })
    expect(resolveTypeSafeKey("   ", "\t\n")).toEqual({ key: null, source: "missing" })
    expect(resolveTypeSafeKey(undefined, undefined)).toEqual({ key: null, source: "missing" })
  })

  test("returned keys are trimmed", () => {
    expect(resolveTypeSafeKey(`  ${own}  `, `  ${platform}  `)).toEqual({
      key: own,
      source: "byok",
    })
    expect(resolveTypeSafeKey(null, `  ${platform}\t`)).toEqual({
      key: platform,
      source: "platform",
    })
  })

  test("a very short key still resolves", () => {
    expect(resolveTypeSafeKey("k", undefined)).toEqual({ key: "k", source: "byok" })
    expect(resolveTypeSafeKey(null, "p")).toEqual({ key: "p", source: "platform" })
  })

  test("prefer=platform makes a valid platform key win over BYOK", () => {
    expect(resolveTypeSafeKey(own, platform, "platform")).toEqual({
      key: platform,
      source: "platform",
    })
  })

  test("prefer=platform falls back to BYOK when the platform key is absent", () => {
    expect(resolveTypeSafeKey(own, undefined, "platform")).toEqual({ key: own, source: "byok" })
    expect(resolveTypeSafeKey(own, "   ", "platform")).toEqual({ key: own, source: "byok" })
  })

  test("prefer=platform with neither key is missing", () => {
    expect(resolveTypeSafeKey(null, undefined, "platform")).toEqual({
      key: null,
      source: "missing",
    })
  })

  test("BYOK wins by default even when a platform key is present", () => {
    expect(resolveTypeSafeKey(own, platform)).toEqual({ key: own, source: "byok" })
    expect(resolveTypeSafeKey(own, platform, "byok")).toEqual({ key: own, source: "byok" })
  })
})

describe("avatarSourceFor", () => {
  test("a missing key is a classic pick unless the call failed", () => {
    expect(avatarSourceFor("missing", "answered")).toBe("missing-key")
    expect(avatarSourceFor("missing", "no-fit")).toBe("missing-key")
    expect(avatarSourceFor("missing", "failed")).toBe("unavailable")
  })

  test("an answered call keeps the resolved key source", () => {
    expect(avatarSourceFor("byok", "answered")).toBe("byok")
    expect(avatarSourceFor("platform", "answered")).toBe("platform")
  })

  test("a no-fit answer is reported honestly regardless of key source", () => {
    expect(avatarSourceFor("byok", "no-fit")).toBe("no-fit")
    expect(avatarSourceFor("platform", "no-fit")).toBe("no-fit")
  })

  test("a failed call is reported as unavailable regardless of key source", () => {
    expect(avatarSourceFor("byok", "failed")).toBe("unavailable")
    expect(avatarSourceFor("platform", "failed")).toBe("unavailable")
  })
})

describe("budgetPermits", () => {
  test("a call is allowed below the limit and denied at or above it", () => {
    expect(budgetPermits(59, 60)).toBe(true)
    expect(budgetPermits(60, 60)).toBe(false)
    expect(budgetPermits(61, 60)).toBe(false)
  })

  test("a negative count is treated as zero", () => {
    expect(budgetPermits(-1, 0)).toBe(false)
    expect(budgetPermits(-5, 1)).toBe(true)
  })
})

describe("previewGate", () => {
  test("an unreadable BYOK key fails without calling Jev", () => {
    expect(previewGate(true, "byok", true)).toEqual({ callJev: false, state: "failed" })
  })

  test("a platform key over budget fails without calling Jev", () => {
    expect(previewGate(false, "platform", false)).toEqual({ callJev: false, state: "failed" })
  })

  test("a platform key within budget calls Jev and answers", () => {
    expect(previewGate(false, "platform", true)).toEqual({ callJev: true, state: "answered" })
  })

  test("a BYOK key calls Jev and answers regardless of budget", () => {
    expect(previewGate(false, "byok", false)).toEqual({ callJev: true, state: "answered" })
    expect(previewGate(false, "byok", true)).toEqual({ callJev: true, state: "answered" })
  })

  test("a missing key calls Jev and answers (missing handled by the source label)", () => {
    expect(previewGate(false, "missing", true)).toEqual({ callJev: true, state: "answered" })
  })
})
