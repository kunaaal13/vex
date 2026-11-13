---
name: code-conventions
description: Kriyabot's code conventions beyond what lint enforces. Load before writing or editing TypeScript, React components, Durable Objects or package code in this repo.
---

# Code conventions

Conventions the tooling cannot check. `bun run check` (oxfmt, type-aware oxlint, tsgo) covers formatting and the rest; read its output rather than guessing.

## Lint

Fix the code until `bun run check` passes. Lint rules and generated files stay as they are: no rule overrides in `.oxlintrc.json`, no `oxlint-disable` comments. Generated shadcn components in `apps/desktop/src/renderer/shared/ui/` get fixed in place too.

## Branching

- **Name, then branch.** Put an awaited answer or a long call in a named `const`, then return early (`const remove = await alert.confirm({…}); if (!remove) return`). An `await`, an object literal or a `.then` chain never sits inside an `if (…)` or a `&&`.
- **One condition per expression.** A ternary picks between two values. For three or more outcomes, use an early-return helper function, a lookup map (`Record<Kind, Label>`), or sibling JSX blocks (`{a ? <A /> : null}{b ? <B /> : null}`).

## React and styling

- **Class names:** join and switch Tailwind classes with `cn` from `cn`. Keep the shared classes in the first argument and put only the varying ones behind the condition:

  ```tsx
  className={cn("rounded-xl border p-3", open ? "border-amber-500/40" : "opacity-70")}
  ```

- **Components:** build from `@/shared/ui` (shadcn). Reach for its `Select`, `Dialog`, `Button` and friends before a native `<select>` or a hand-rolled widget; add a missing one with the shadcn CLI.
- **Hooks:** read `apps/desktop/src/renderer/shared/hooks` before writing a `useEffect` for a listener, timer, hotkey, latest-value ref, stored state or prop change, and use the hook there. A new hook goes in that folder, one hook per file named after it (`use-hotkey.ts`); `shared/lib` stays free of React.
- **Component body order:** group related declarations with no blank line inside a group, and one blank line between groups: external hooks (router, query, context), then local state and refs, then derived values, then effects, then handlers, then the return. A blank line marks a new concern, so a group that grows past a screen is a sign to extract a hook or a child component.
- **Icons:** `@/shared/ui/icons` (Hugeicons stroke-rounded; add a name to its `GLYPHS` table, never import `@hugeicons/*` elsewhere), marked `aria-hidden="true"` beside visible text, or given an `aria-label` when they stand alone.
- **Copy:** user-facing text says what to do next, in plain words ("Sign in to Claude in Settings → Engines").

## Boundaries

- **Inputs:** every `@callable()` and DO RPC method parses its argument with its zod schema (`Input.parse(input)`) on the first line.
- **DO RPC values** must survive structured clone: plain objects, strings, numbers. Send free-form data (JSON schemas, tool lists) as a JSON string and parse it on the other side.
- **SQLite blobs** go through `ctx.storage.sql.exec`; the agents SDK's `this.sql` template rejects `ArrayBuffer`.
- **Secrets** never reach logs, errors or the browser. Errors name what failed, not the value.

## Shared helpers

- **Type checks:** a small local type or presence check goes through `@kriyabot/shared/guards` (`isString`, `isNumber`, `isInteger`, `isObject`, `hasKey`, `isArray`, `isUndefined`, `isArrayBuffer`, …) in place of `typeof`, `Array.isArray`, `Number.isInteger`, `instanceof` and `=== undefined`. A guard missing there gets added there. Data from outside is parsed with a schema instead (see Types and evidence).
- **Caught errors:** turn a caught value into text with `errorMessage(cause, fallback)` from `@kriyabot/shared/errors`.

## Types and evidence

Types state what the code knows. Don't widen a value the code knows, and don't assert a type the code hasn't checked. Adapted from `dmmulroy/anti-slop`; no lint plugin enforces these, so follow them by hand.

- **Parse at boundaries.** Data from outside (JSON, RPC, storage, messages, SDK callbacks) is parsed with a zod schema into a named type where it arrives. Past that point, functions take the parsed type.
- **No `unknown` parameters.** A function takes `unknown` only as:
  - the subject of a type predicate (`(v: unknown): v is X`);
  - a caught value named `cause`;
  - the input of a boundary parser whose whole job is turning raw input into a typed value (`registryEntries(response: unknown)`);
  - a parameter of a library override whose signature it must match.
- **No `unknown` returns or aliases.** A function contract never returns `unknown`, `Promise<unknown>` or `PromiseLike<unknown>`, and no type alias resolves to `unknown`. Return the parsed type.
- **No `object` parameters.** Not `object`, and not a union with it. Name the type.
- **No open dictionaries of `unknown`.** No parameter, return, field or alias is typed `Record<string, unknown>`, `Record<string, any>`, `{ [key: string]: object }` or `{}`-valued. Parse into a named type, or use the library's own type (mdast `Node`, Shiki's bundles). Two cases are fine: `isObject` and `isPlainObject` narrowing to `Record<string, unknown>`, and a generic constraint such as `T extends Record<string, unknown>`.
- **No known-value widening.** Don't send a value of known type into an explicit `unknown`, `object` or open-dictionary target, or into a local `unknown` type predicate. For a literal map, keep its keys: `const handlers = { start } satisfies Record<string, Handler>`, not `const handlers: Record<string, Handler> = { start }`. A finite-key `Record<Kind, Label>` is fine.
- **No widen-then-assert.** Never store a known value as `unknown`, `any`, `object` or a broad record and later `as` it back.
- **Type assertions:**
  - Every `as` other than `as const` is preceded by a `// SAFETY:` comment naming the invariant that makes it true (`// SAFETY: parseUserId validated the id before branding it.`). If you can't write that sentence, parse instead.
  - Never chain assertions (`x as unknown as T`, `x as object as T`).
- **`typeof`** appears only inside the type predicates in `@kriyabot/shared/guards`, and in existence probes (`typeof window === "undefined"`). Everywhere else, use a guard or a schema.
- **No `Reflect.get` or `Reflect.apply`.** Use typed property access and plain calls; if the key or function comes from outside, parse it.
- **No `shape` in names.** Name a type or value after what it is (`UserRow`, `BotSummary`), not `UserShape`. Reading `schema.shape` from zod is fine.

## Arrays and objects

- **One pass, not filter-then-map.** Don't chain `.filter(…).map(…)` or `.map(…).filter(…)` on an array. Use iterator helpers (`list.values().filter(…).map(…).toArray()`), a single `flatMap(x => cond ? [y] : [])`, or a loop that pushes into a fresh array. Check that ordering, indexes and truthiness stay the same when you rewrite.
- **Reducers own their accumulator.** In `reduce`, mutate the fresh accumulator and return it (`acc.push(x); return acc`, `Object.assign(acc, …)`). Never copy it each step (`[...acc, x]`, `{ ...acc }`, `acc.concat(…)`, `acc.slice()`, `Object.assign({}, acc, …)`).
- **Lookup tables: a named value type and `satisfies`.** A table keyed by a finite set (`STATUS`, `KIND`, `PROVIDERS`) gets its row type named (`interface StatusLook { label: string; dot: string }`) and checks its keys with `satisfies Record<Key, StatusLook>`; never an inline object type inside an annotation (`const STATUS: Record<Kind, { label: string }> = …`). `NonNullable<T>` over `Exclude<T, null>`.
- **No `{}` branch to omit a field.** Not `...(cond ? { field } : {})`: leaving a field out isn't the same as setting it to `undefined`, and the ternary hides that choice. Build the object, then set the field under an `if`, or give the field a type that takes `undefined` and pass the value.

## Tests

- **No module mocking.** No `mock.module`, `vi.mock` or `jest.mock`. Pass the dependency in through a real seam (a parameter, an options object, an interface) and give the test a fake.

## Spacing

Blank lines separate top-level declarations, surround multiline bindings, come before `if`, loops, `return` and `throw`, and follow a closing block. A run of single-line bindings stays together, and so do imports and overload signatures. A binding with its own leading comment starts a new group. Never delete an existing blank line to satisfy this.

## Comments

Doc-comment every export with one or two lines on what it is for. Inside functions, comment only the reason behind a choice the code cannot show.
