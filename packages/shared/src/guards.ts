/** Any callable. `never[]` params let narrowing keep the original function type. */
export type AnyFn = (...args: never[]) => unknown

export type Primitive = string | number | bigint | boolean | symbol | null | undefined

export const isString = (v: unknown): v is string => typeof v === "string"

export const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v.length > 0

/** Number, excluding `NaN`. */
export const isNumber = (v: unknown): v is number => typeof v === "number" && !Number.isNaN(v)

/** Number, excluding `NaN` and `±Infinity`. */
export const isFiniteNumber = (v: unknown): v is number => Number.isFinite(v)

export const isInteger = (v: unknown): v is number => Number.isInteger(v)

export const isBigInt = (v: unknown): v is bigint => typeof v === "bigint"

export const isBoolean = (v: unknown): v is boolean => typeof v === "boolean"

export const isSymbol = (v: unknown): v is symbol => typeof v === "symbol"

export const isFn = (v: unknown): v is AnyFn => typeof v === "function"

export const isUndefined = (v: unknown): v is undefined => v === undefined

export const isNull = (v: unknown): v is null => v === null

/** `null` or `undefined`. */
export const isNil = (v: unknown): v is null | undefined => v === null || v === undefined

/** Anything except `null` and `undefined`. */
export const isDefined = <T>(v: T): v is NonNullable<T> => v !== null && v !== undefined

export const isPrimitive = (v: unknown): v is Primitive =>
  v === null || (typeof v !== "object" && typeof v !== "function")

/** Non-null object that is not an array. Class instances pass; see `isPlainObject`. */
export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

/** Object literal or `Object.create(null)`: prototype is `Object.prototype` or `null`. */
export const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null) return false

  const proto: unknown = Object.getPrototypeOf(v)

  return proto === Object.prototype || proto === null
}

export const isArray = (v: unknown): v is unknown[] => Array.isArray(v)

export const isNonEmptyArray = <T>(v: readonly T[]): v is [T, ...T[]] => v.length > 0

/** Any thenable, so native and foreign promises both pass. */
export const isPromise = (v: unknown): v is PromiseLike<unknown> =>
  (typeof v === "object" || typeof v === "function") &&
  v !== null &&
  // SAFETY: `v` is a non-null object or function here, so reading `then` is safe; its type is checked next.
  typeof (v as { then?: unknown }).then === "function"

/** `Date` holding a real time; `new Date("x")` fails. */
export const isDate = (v: unknown): v is Date => v instanceof Date && !Number.isNaN(v.getTime())

export const isError = (v: unknown): v is Error => v instanceof Error

export const isRegExp = (v: unknown): v is RegExp => v instanceof RegExp

/** A raw binary buffer, e.g. a SQLite BLOB column. */
export const isArrayBuffer = (v: unknown): v is ArrayBuffer => v instanceof ArrayBuffer

export const isMap = (v: unknown): v is Map<unknown, unknown> => v instanceof Map

export const isSet = (v: unknown): v is Set<unknown> => v instanceof Set

/** Own or inherited key check that narrows `obj` to include `key`. */
export const hasKey = <K extends PropertyKey>(obj: unknown, key: K): obj is Record<K, unknown> =>
  isObject(obj) && key in obj

/** Own-key check (never the prototype's) that narrows `obj` to include `key`: safe on untrusted JSON. */
export const hasOwnKey = <K extends PropertyKey>(obj: unknown, key: K): obj is Record<K, unknown> =>
  isObject(obj) && Object.hasOwn(obj, key)

/**
 * Whether `key` is one of `table`'s own keys (never the prototype's, so `toString` is not), narrowing
 * it to the table's key type: a lookup in a `satisfies Record<string, …>` table by an outside string.
 */
export const isOwnKeyOf = <T extends Readonly<Record<string, unknown>>>(
  table: T,
  key: string,
): key is Extract<keyof T, string> => Object.hasOwn(table, key)
