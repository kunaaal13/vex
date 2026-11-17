import { describe, expect, test } from "bun:test"

import { avatarSourceFor, resolveTypeSafeKey } from "./typesafe-key"

const own = "ts_byok_abcdefgh"
const platform = "ts_platform_12345678"

describe("resolveTypeSafeKey", () => {
  test("utilities prefer platform funding even when a user key is present", () => {
    expect(resolveTypeSafeKey(own, platform)).toEqual({ key: platform, source: "platform" })
  })

  test("utilities work without a BYOK key", () => {
    for (const byok of [null, undefined, "", "   "]) {
      expect(resolveTypeSafeKey(byok, platform)).toEqual({ key: platform, source: "platform" })
    }
  })

  test("utilities use a saved BYOK key only when the platform key is absent", () => {
    for (const missing of [null, undefined, "", "   "]) {
      expect(resolveTypeSafeKey(own, missing)).toEqual({ key: own, source: "byok" })
    }
  })

  test("absent or blank credentials skip Jev", () => {
    expect(resolveTypeSafeKey(null, undefined)).toEqual({ key: null, source: "missing" })
    expect(resolveTypeSafeKey("   ", "\t\n")).toEqual({ key: null, source: "missing" })
  })

  test("returned keys are trimmed", () => {
    expect(resolveTypeSafeKey(`  ${own}  `, `  ${platform}  `)).toEqual({
      key: platform,
      source: "platform",
    })
    expect(resolveTypeSafeKey(`  ${own}  `, undefined)).toEqual({ key: own, source: "byok" })
  })

  test("high-volume work never consumes platform quota", () => {
    expect(resolveTypeSafeKey(null, platform, "high-volume")).toEqual({
      key: null,
      source: "missing",
    })
    expect(resolveTypeSafeKey("  ", platform, "high-volume")).toEqual({
      key: null,
      source: "missing",
    })
    expect(resolveTypeSafeKey(own, platform, "high-volume")).toEqual({ key: own, source: "byok" })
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
