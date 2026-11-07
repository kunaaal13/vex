# @kriyabot/shared

Runtime-agnostic utilities with no domain knowledge. Safe to import from the browser, the Worker and the runner.

| Import                    | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kriyabot/shared/guards` | Type guards: `isString`, `isNonEmptyString`, `isNumber` (rejects `NaN`), `isFiniteNumber`, `isInteger`, `isBigInt`, `isBoolean`, `isSymbol`, `isPrimitive`, `isNull`, `isUndefined`, `isNil`, `isDefined`, `isObject`, `isPlainObject`, `isArray`, `isNonEmptyArray`, `isFn`, `isPromise` (any thenable), `isDate` (valid only), `isError`, `isRegExp`, `isArrayBuffer`, `isMap`, `isSet`, `hasKey`, `hasOwnKey` (own keys only, for untrusted JSON) |
| `@kriyabot/shared/errors` | `errorMessage(cause, fallback)`: a caught value's message, or the fallback                                                                                                                                                                                                                                                                                                                                                                           | pure |

- Reach for a guard instead of an inline `typeof` / `instanceof` check.
- Code that knows about bots, threads or engines belongs in its domain package.
