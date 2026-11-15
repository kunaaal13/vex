---
name: code-conventions
description: Code conventions for Kriyabot. Load before writing or editing TypeScript, React components, Durable Objects, or package code in this repository.
---

# Code conventions

Apply the rules below alongside the repository's automated checks. Types preserve evidence: keep what the code knows, and parse what it does not.

## Workflow

1. **Load.** For React or UI changes, read [React and styling](references/react.md) before editing. Done when the guidance for the touched code is loaded.
2. **Apply.** Check every changed declaration and expression against the applicable rules below. Done when each change follows them, including their stated exceptions.
3. **Verify.** Fix code until `bun run check` passes; use its output rather than guessing. Keep lint rules and generated files unchanged: no `.oxlintrc.json` overrides or `oxlint-disable` comments. Fix generated shadcn components in `apps/desktop/src/renderer/shared/ui/` in place. Done when checks pass without weakening them; if blocked, report the failing command and blocker.

## Control flow

- **Name, then branch.** Put an awaited answer or long call in a named `const`, then return early: `const remove = await alert.confirm(…); if (!remove) return`. Keep `await`, object literals, and `.then` chains out of `if` conditions and `&&` expressions.
- **Two-way ternaries.** For three or more outcomes, use an early-return helper, a lookup map, or sibling JSX blocks (`{a ? <A /> : null}{b ? <B /> : null}`).

## Boundaries

- **Parse on arrival.** Parse external JSON, RPC, storage, messages, and SDK callbacks with a Zod schema into a named type; pass that parsed type inward. Every `@callable()` and DO RPC method parses its argument with its schema (`Input.parse(input)`) on the first line.
- **Clone-safe RPC.** Send plain objects, strings, and numbers. Serialize free-form data such as JSON schemas and tool lists as JSON strings, then parse them on receipt.
- **SQLite blobs.** Use `ctx.storage.sql.exec`; the agents SDK's `this.sql` template rejects `ArrayBuffer`.
- **Secrets.** Keep secret values out of logs, errors, and the browser. Errors name what failed, not the value.

## Types and evidence

These rules are adapted from `dmmulroy/anti-slop` and require manual review.

- **Named types.** Use domain types or library types (mdast `Node`, Shiki's bundles), rather than `object` parameters, unions containing `object`, or open dictionaries in parameters, returns, fields, or aliases. This excludes `Record<string, unknown>`, `Record<string, any>`, `{ [key: string]: object }`, and `{}`-valued dictionaries. Exceptions: `isObject` and `isPlainObject` may narrow to `Record<string, unknown>`; generic constraints may use `T extends Record<string, unknown>`.
- **Raw inputs only.** An `unknown` parameter is allowed only as a type-predicate subject, a caught value named `cause`, a boundary parser's raw input (`registryEntries(response: unknown)`), or a library override parameter whose signature must match. Return parsed types: contracts and aliases must not resolve to `unknown`, `Promise<unknown>`, or `PromiseLike<unknown>`.
- **Preserve evidence.** Keep known values in their inferred or named types. Do not widen them to `unknown`, `object`, an open dictionary, or a local `unknown` predicate, or temporarily store them as `unknown`, `any`, `object`, or a broad record to assert them back later. Preserve literal-map keys with `const handlers = { start } satisfies Record<string, Handler>`; finite-key `Record<Kind, Label>` annotations are fine.
- **Justified assertions.** Precede every `as` except `as const` with a `// SAFETY:` comment naming the proven invariant (`// SAFETY: parseUserId validated the id before branding it.`). If the invariant cannot be stated, parse instead. Chained assertions such as `x as unknown as T` and `x as object as T` are prohibited.
- **Shared guards.** Use `@kriyabot/shared/guards` for local type and presence checks; add missing guards there. This replaces inline `typeof`, `Array.isArray`, `Number.isInteger`, `instanceof`, and `=== undefined`. `typeof` is allowed only inside that module's type predicates and in existence probes (`typeof window === "undefined"`). External data uses schemas, as above.
- **Typed access.** Use typed property access and direct calls; parse external keys and functions. Do not use `Reflect.get` or `Reflect.apply`.
- **Domain names.** Name types and values after what they represent (`UserRow`, `BotSummary`), without `shape` in their names. Reading Zod's `schema.shape` is fine.
- **Caught errors.** Use `errorMessage(cause, fallback)` from `@kriyabot/shared/errors` to turn a caught value into text.

## Collections

- **One pass.** Combine selection and transformation with iterator helpers (`list.values().filter(…).map(…).toArray()`), `flatMap(x => cond ? [y] : [])`, or a loop pushing into a fresh array. Do not chain array `.filter(…).map(…)` or `.map(…).filter(…)`. Preserve ordering, indexes, and truthiness when rewriting.
- **Owned accumulators.** In `reduce`, mutate the fresh accumulator (`acc.push(x); return acc`, `Object.assign(acc, …)`). Do not copy it per iteration with spreads, `concat`, `slice`, or `Object.assign({}, acc, …)`.
- **Lookup tables.** For finite-key tables (`STATUS`, `KIND`, `PROVIDERS`), declare a named value type and use `satisfies Record<Key, Value>`. Do not use inline value types inside annotations such as `const STATUS: Record<Kind, { label: string }> = …`. Use `NonNullable<T>` instead of `Exclude<T, null>`.
- **Optional fields.** Build the object, then assign the field under an `if`, or declare a field accepting `undefined` and pass that value. Do not use `...(cond ? { field } : {})`: omission differs from setting `undefined`, and the ternary hides the choice.

## Tests

Inject dependencies through a parameter, options object, or interface and supply fakes. Module mocking (`mock.module`, `vi.mock`, `jest.mock`) is prohibited.

## Spacing and comments

- **Concern groups.** Separate top-level declarations with blank lines; surround multiline bindings; add blank lines before `if`, loops, `return`, and `throw`, and after closing blocks. Keep runs of single-line bindings, imports, and overload signatures together. A binding with its own leading comment starts a new group. Preserve existing blank lines when satisfying these rules.
- **Purpose comments.** Doc-comment every export with one or two lines on its purpose. Inside functions, explain only reasons the code cannot show.
