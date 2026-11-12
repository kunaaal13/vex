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
- **Icons:** `lucide-react`, marked `aria-hidden="true"` beside visible text, or given an `aria-label` when they stand alone.
- **Copy:** user-facing text says what to do next, in plain words ("Sign in to Claude in Settings → Engines").

## Boundaries

- **Inputs:** every `@callable()` and DO RPC method parses its argument with its zod schema (`Input.parse(input)`) on the first line.
- **DO RPC values** must survive structured clone: plain objects, strings, numbers. Send free-form data (JSON schemas, tool lists) as a JSON string and parse it on the other side.
- **SQLite blobs** go through `ctx.storage.sql.exec`; the agents SDK's `this.sql` template rejects `ArrayBuffer`.
- **Secrets** never reach logs, errors or the browser. Errors name what failed, not the value.

## Shared helpers

- **Type checks:** every runtime type or presence check goes through `@kriyabot/shared/guards` (`isString`, `isNumber`, `isInteger`, `isObject`, `hasKey`, `isArray`, `isUndefined`, `isArrayBuffer`, …) in place of `typeof`, `Array.isArray`, `Number.isInteger`, `instanceof` and `=== undefined`. A guard missing there gets added there.
- **Caught errors:** turn a caught value into text with `errorMessage(cause, fallback)` from `@kriyabot/shared/errors`.

## Comments

Doc-comment every export with one or two lines on what it is for. Inside functions, comment only the reason behind a choice the code cannot show.
