import { expect, test } from "bun:test"

import { errorMessage as existingErrorMessage } from "@vex/core/shared/errors"
import { isDefined as existingIsDefined } from "@vex/core/shared/guards"
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, hasOwnKey, isDefined, isFiniteNumber, isNumber } from "@vex/core/utils/guards"
import { sha256Text } from "@vex/core/utils/hash"
import { JsonValue, toJsonValue } from "@vex/core/utils/json"

test("existing frontend entry points resolve to the same utility implementations", () => {
  expect(existingErrorMessage).toBe(errorMessage)
  expect(existingIsDefined).toBe(isDefined)
})

test("number guards preserve the distinction between finite values and infinity", () => {
  expect(isNumber(0)).toBe(true)
  expect(isNumber(Infinity)).toBe(true)
  expect(isNumber(NaN)).toBe(false)
  expect(isNumber("1")).toBe(false)
  expect(isFiniteNumber(Infinity)).toBe(false)
  expect(isFiniteNumber(-1)).toBe(true)
})

test("presence and own-key guards do not confuse falsy values or inherited keys", () => {
  expect(isDefined(0)).toBe(true)
  expect(isDefined(false)).toBe(true)
  expect(isDefined("")).toBe(true)
  expect(isDefined(null)).toBe(false)
  expect(isDefined(undefined)).toBe(false)
  expect(hasKey({ value: 1 }, "toString")).toBe(true)
  expect(hasOwnKey({ value: 1 }, "toString")).toBe(false)
  expect(hasOwnKey({ value: undefined }, "value")).toBe(true)
})

test("caught error messages fall back without trusting arbitrary message fields", () => {
  expect(errorMessage(new Error("Failed"), "Fallback")).toBe("Failed")
  expect(errorMessage(new Error(""), "Fallback")).toBe("Fallback")
  expect(errorMessage({ message: "Not an Error" }, "Fallback")).toBe("Fallback")
  expect(errorMessage(null, "Fallback")).toBe("Fallback")
})

test("JSON conversion preserves valid values and drops non-JSON fields by round trip", () => {
  expect(toJsonValue({ nested: [false, 0, null, "value"] })).toEqual({
    nested: [false, 0, null, "value"],
  })
  expect(toJsonValue({ keep: 1, omit: undefined })).toEqual({ keep: 1 })
  expect(toJsonValue(new Date("2026-01-01T00:00:00Z"))).toBe("2026-01-01T00:00:00.000Z")
  expect(JsonValue.safeParse({ value: undefined }).success).toBe(false)
})

test("JSON conversion refuses unsupported primitives", () => {
  expect(toJsonValue(1n)).toBeNull()
  expect(toJsonValue(undefined)).toBeNull()
})

test.each([
  ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
  ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  ["café", "850f7dc43910ff890f8879c0ed26fe697c93a067ad93a7d50f466a7028a9bf4e"],
  ["a\nb", "7e18f737311b2dc3b2f269dd78396b0351f14fb66efa879f768cb23181883c78"],
])("text hashing preserves UTF-8 bytes for %j", async (text, digest) => {
  expect(await sha256Text(text)).toBe(digest)
})
