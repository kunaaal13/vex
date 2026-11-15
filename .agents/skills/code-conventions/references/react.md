# React and styling

Read before writing or editing React components, hooks, styles, icons, or interface copy.

- **Class names.** Use `cn` from `cn` to join and switch Tailwind classes. Keep shared classes in the first argument and vary only the conditional classes:

  ```tsx
  className={cn("rounded-xl border p-3", open ? "border-amber-500/40" : "opacity-70")}
  ```

- **Shared components.** Build from `@/shared/ui` (shadcn). Prefer its `Select`, `Dialog`, `Button`, and other widgets to native or hand-rolled alternatives; add missing components with the shadcn CLI.
- **Shared hooks.** Read `apps/desktop/src/renderer/shared/hooks` before writing a `useEffect` for a listener, timer, hotkey, latest-value ref, stored state, or prop change; use the existing hook. Put new hooks there, one per file named after the hook (`use-hotkey.ts`). Keep `shared/lib` free of React.
- **Component order.** Group declarations by concern: external hooks (router, query, context), local state and refs, derived values, effects, handlers, then the return. Keep related declarations together without blank lines inside a group; separate groups with one blank line. Extract a hook or child component when a group grows past a screen.
- **Icons.** Import from `@/shared/ui/icons` (Hugeicons stroke-rounded); add names to its `GLYPHS` table. Keep `@hugeicons/*` imports inside that module. Use `aria-hidden="true"` beside visible text and `aria-label` for standalone icons.
- **Actionable copy.** Say what to do next in plain words: "Sign in to Claude in Settings → Engines".
