import { describe, expect, test } from "bun:test"

import {
  hasKey,
  isArray,
  isBigInt,
  isBoolean,
  isDate,
  isDefined,
  isError,
  isFiniteNumber,
  isFn,
  isInteger,
  isMap,
  isNil,
  isNonEmptyArray,
  isNonEmptyString,
  isNull,
  isNumber,
  isObject,
  isPlainObject,
  isPrimitive,
  isPromise,
  isRegExp,
  isSet,
  isString,
  isSymbol,
  isUndefined,
} from "./guards"

class Box {
  value = 1
}

describe("guards", () => {
  test("primitives", () => {
    expect(isString("")).toBe(true)
    expect(isString(1)).toBe(false)
    expect(isNonEmptyString("a")).toBe(true)
    expect(isNonEmptyString("")).toBe(false)
    expect(isNumber(1)).toBe(true)
    expect(isNumber(Number.NaN)).toBe(false)
    expect(isNumber("1")).toBe(false)
    expect(isFiniteNumber(Infinity)).toBe(false)
    expect(isInteger(1.5)).toBe(false)
    expect(isBigInt(1n)).toBe(true)
    expect(isBoolean(false)).toBe(true)
    expect(isBoolean(0)).toBe(false)
    expect(isSymbol(Symbol("s"))).toBe(true)
  })

  test("nullish", () => {
    expect(isNull(null)).toBe(true)
    expect(isUndefined(undefined)).toBe(true)
    expect(isNil(null)).toBe(true)
    expect(isNil(0)).toBe(false)
    expect(isDefined(0)).toBe(true)
    expect(isDefined(undefined)).toBe(false)
    expect(isPrimitive(null)).toBe(true)
    expect(isPrimitive({})).toBe(false)
  })

  test("objects", () => {
    expect(isObject({})).toBe(true)
    expect(isObject(new Box())).toBe(true)
    expect(isObject([])).toBe(false)
    expect(isObject(null)).toBe(false)
    expect(isPlainObject({})).toBe(true)
    expect(isPlainObject(Object.create(null))).toBe(true)
    expect(isPlainObject(new Box())).toBe(false)
    expect(isArray([])).toBe(true)
    expect(isNonEmptyArray([1])).toBe(true)
    expect(isNonEmptyArray([])).toBe(false)
    expect(hasKey({ a: 1 }, "a")).toBe(true)
    expect(hasKey({ a: 1 }, "b")).toBe(false)
    expect(hasKey("a", "length")).toBe(false)
  })

  test("functions and promises", () => {
    expect(isFn(() => 1)).toBe(true)
    expect(isFn({})).toBe(false)
    expect(isPromise(Promise.resolve())).toBe(true)
    // oxlint-disable-next-line unicorn/no-thenable -- foreign thenables are the case under test
    expect(isPromise({ then: () => undefined })).toBe(true)
    // oxlint-disable-next-line unicorn/no-thenable -- a non-callable `then` must be rejected
    expect(isPromise({ then: 1 })).toBe(false)
    expect(isPromise(null)).toBe(false)
  })

  test("built-ins", () => {
    expect(isDate(new Date())).toBe(true)
    expect(isDate(new Date("x"))).toBe(false)
    expect(isError(new TypeError())).toBe(true)
    expect(isRegExp(/a/)).toBe(true)
    expect(isMap(new Map())).toBe(true)
    expect(isSet(new Set())).toBe(true)
  })
})
