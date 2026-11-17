# Frontend coherence

Read-only audit of `apps/desktop/src/renderer` at `2afde517`, with `docs/interface.md` and `docs/architecture.md` as the binding decisions. It maps what the renderer is, ranks what to delete, names the component APIs to collapse onto, fixes one scale per dimension, and sequences the work so two threads can run at once without touching the same file.

The import graph is already clean. There is no feature to feature, page to page or entity to entity import, no shared module reaching upward, and every slice has an `index.ts`; only two route files reach past one (`pages/inbox/search.ts` and `pages/bot-gallery/search.ts`). The incoherence is ownership, duplication and drift: a widgets layer living inside `app/layout`, a flat 72 file `shared/ui`, eight hand written page shells, six near-identical sidebar row class strings, two diverging user message bubbles, and about 1,000 lines of reachable dead code.

## 1. Current structure, and the target

```mermaid
graph TD
  routes["routes/ · 553 lines · 12 route shells"] --> app
  app["app/ · 2,402 lines · shell plus a de facto widgets layer<br/>app-shell 521 · bot-roster 477 · plan-usage 356 · command-palette 297"]
  app --> pages
  app --> features
  pages["pages/ · 22,013 lines · 12 slices<br/>chat 5,069 (chat-page.tsx 1,962) · bot-settings 4,495 · settings 4,582"]
  pages --> features
  pages --> entities
  features["features/ · 6,179 lines · 23 slices, six with one consumer"]
  features --> entities
  entities["entities/ · 3,122 lines · bot, project, routine, timeline"]
  features --> shared
  pages --> shared
  entities --> shared
  shared["shared/ · 23,938 lines<br/>ui 72 flat files · hooks 57 · lib 65 · api 35"]
```

Two structural reads matter more than the line counts. First, `app/layout` is a widgets layer: twelve modules of navigation, rosters, palettes and menus that the router never sees, plus one true app frame. Under FSD that content splits three ways, since widgets are discouraged: the frame stays in `app`, reusable row and menu behaviour moves into the entity that owns the noun, and screen specific composition moves into the page. Second, `shared/ui` is a bucket, not a layer: primitives (`button`, `input`, `dialog`), layout (`page-header`, `settings-panel`), domain-adjacent pickers (`quiet-picker`, `schedule-picker`, `timezone-picker`) and one 827 line `prompt-editor` share a folder with no ordering rule, so every import looks equally legitimate. Pickers for a routine's quiet hours are not infrastructure.

Target, by layer:

| Layer       | Contents                                                                                                                                                                                                               | Rule enforced                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `app/`      | `shell/` (frame, sidebar, title bar, mobile tabs), `styles/`, providers, router                                                                                                                                        | app wide layout and providers only; no entity nouns |
| `pages/`    | 12 slices, one route each, slice private decomposition                                                                                                                                                                 | anything with one consumer stays here               |
| `features/` | 12 slices: `attachments`, `ask-vector`, `add-project`, `chat-actions`, `chat-outline`, `contextual-greetings`, `find-in-chat`, `manage-project`, `memory-history`, `model-picker`, `project-git`, `start-project-chat` | two or more consumers, or an app wide action        |
| `entities/` | `bot`, `project`, `routine`, `timeline`, each with `model/`, `ui/`, `actions/`                                                                                                                                         | entity owns its row, menu and status presentation   |
| `shared/`   | `api/`, `auth/`, `hooks/`, `lib/`, `ui/{primitives,layout,overlays}`                                                                                                                                                   | no business rules, no picker for a domain field     |

The `actions/` segment on an entity is the load bearing change. It is what lets `app/layout` and `features/manage-project` stop reimplementing "delete this bot", and it is where the four copy pasted context menus collapse.

## 2. Deletions, ranked

Ranked by what the deletion buys: dead code first (nothing depends on it), then god files whose split removes the most future collisions, then duplicated surfaces.

| #   | Delete                                                                                                                                                                                                                                                      | Lines | Replaced by                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `shared/ui/handoff-beam.tsx` plus the helpers it is the last consumer of (`shared/lib/handoff-beam/{random,spring}.ts`, `shared/hooks/{use-visible-loop,use-element-size,use-bjork-tone}.ts` with `use-visible-loop.test.tsx`, `shared/ui/live-region.tsx`) | 985   | nothing; zero importers of the module or of the helpers. `shared/lib/handoff-beam/{palette,tone}.ts` stay as the tone definition even though the helper chain no longer reads them                                                           |
| 2   | `pages/chat/ui/chat-page.tsx` as one file                                                                                                                                                                                                                   | 1,962 | `conversation.tsx` (scroll, controller, drafts), `timeline-view.tsx` (message rows and grouping), `composer-dock.tsx` (composer, trays, strips, queue), `empty-state.tsx`, and a `chat-page.tsx` of about 120 lines doing route wiring       |
| 3   | `shared/ui/{empty,hover-card,scroll-area,spinner,brand-mark}.tsx`                                                                                                                                                                                           | 233   | nothing; no importers for any of them                                                                                                                                                                                                        |
| 4   | `shared/ui/card.tsx`                                                                                                                                                                                                                                        | 91    | `SettingsCard` from `shared/ui/settings-panel.tsx`; the only consumer is `pages/bot-settings/ui/secrets-card.tsx`, so this lands in T5, not T2                                                                                               |
| 5   | `features/approval-mode/`, `features/pinned-messages/`, `features/role-change/`, `features/chat-link/`                                                                                                                                                      | 724   | `pages/chat/ui/`; each has exactly one consumer, `pages/chat/ui/chat-page.tsx`, so the slice is a folder with an `index.ts` and one reader                                                                                                   |
| 6   | `features/code-changes/`                                                                                                                                                                                                                                    | 784   | `pages/chat/ui/changes/`; single consumer, and it already imports `shared/ui/code-diff`                                                                                                                                                      |
| 7   | `features/shortcuts-sheet/`                                                                                                                                                                                                                                 | 76    | `app/shell/shortcuts-sheet.tsx`; the shortcut opens from the shell, not from a page                                                                                                                                                          |
| 8   | `shared/ui/setting-pill.ts` plus the three local `PILL` constants in `features/project-git/ui/branch-picker.tsx:24`, `pages/chat/ui/chat-runner-picker.tsx:23`, `pages/chat/ui/chat-project-picker.tsx:32`                                                  | 12    | `variant="pill"` on `Button`, one cva variant. `setting-pill.ts` has five importers today (`shared/ui/{quiet,schedule,timezone}-picker.tsx` and `pages/bot-settings/ui/routines/{routine-form,watch-picker}.tsx`), so it lands in T7, not T2 |
| 9   | `shared/ui/vex-lockup.tsx`                                                                                                                                                                                                                                  | 29    | `shared/ui/brand-logo.tsx`, which already owns every other mark. `shared/ui/auth-layout.tsx:3` imports it for the sign-in and sign-up pages, so `brand-mark.tsx` was never its only reference: it lands in T5 with `auth-layout.tsx`         |
| 10  | `entities/bot/ui/status-dot.tsx` second implementation, and `StatusDot` inside `shared/ui/status-chip.tsx`                                                                                                                                                  | 62    | one `StatusDot` in `shared/ui/status-chip.tsx` with a `tone`, and the bot entity passes the badge                                                                                                                                            |
| 11  | `pages/settings/ui/settings-layout.tsx:215` (`export const SettingsHeader = PageHeader`)                                                                                                                                                                    | 1     | `PageHeader` imported directly in the settings pages. The alias is exported and in use, so it lands in T5, not T2                                                                                                                            |
| 12  | Eight copies of the page shell string (`mx-auto ... px-4 pt-12 pb-16 sm:pt-16`, with four different widths and two different bottom paddings) in `pages/{inbox,bot-gallery,project,routines,new-bot,rooms,bot-settings,settings}`                           | 0 net | `PageBody` (section 3)                                                                                                                                                                                                                       |
| 13  | `--color-text-secondary` and its nine `text-text-secondary` uses                                                                                                                                                                                            | 2     | `muted-foreground`, byte identical in both modes at `app/styles/index.css:163` and `:199`                                                                                                                                                    |
| 14  | The second user message bubble at `pages/rooms/ui/room-page.tsx:466`                                                                                                                                                                                        | 14    | `MessageBubble` from `entities/timeline`; it is the same bubble the chat draws at `pages/chat/ui/chat-page.tsx:206` with a different width, radius and background                                                                            |
| 15  | Unused theme tokens: `--color-chart-1` to `--color-chart-5`, `--color-status-open`, `--color-status-merged`, `--color-overlay-surface`, `--color-card-foreground`, `--color-popover-foreground`, `--color-brand-mark-tile`, `--app-inset-radius`            | 12    | existing roles; no renderer file references any of them                                                                                                                                                                                      |

Net: T2 deletes 1,218 lines across 13 files and replaces none of them, which is what shipped in PR #63. About 1,580 lines move into the slice that actually uses them. Seven `shared/ui` files go in T2, and three more follow in T5 and T7. Nothing here changes behaviour, so the whole list lands before any visual work starts.

## 3. Component APIs to collapse onto

Six APIs absorb twenty-one duplicated surfaces. Prop shapes are the whole contract; anything not listed does not exist.

**`PickerPill`** (`shared/ui/picker-pill.tsx`, new) absorbs the trigger half of `quiet-picker`, `schedule-picker`, `timezone-picker`, `pages/bot-settings/ui/routines/watch-picker.tsx` and `features/approval-mode/ui/approval-mode-picker.tsx`. Each keeps its popover body as children; nobody rebuilds the trigger again.

```tsx
type PickerPillProps = {
  label: string
  icon?: IconComponent
  summary?: string
  disabled?: boolean
  align?: "start" | "center" | "end"
  children: ReactNode
}
```

**`PageBody`** (`shared/ui/page-body.tsx`, new) absorbs the eight shell strings and the private `Section` width switch at `pages/bot-settings/ui/bot-settings-page.tsx:175`.

```tsx
type PageBodyProps = { width?: "form" | "list" | "wide"; children: ReactNode }
```

Widths resolve to `max-w-xl`, `max-w-3xl`, `max-w-4xl`; padding is one value. `PageHeader` keeps `{ title, description, action, align }` and becomes the only page title in the app, which also deletes the `text-[28px]`, `text-[30px]` and `text-[34px]` title variants at `shared/ui/page-header.tsx:34`, `pages/home/ui/home-page.tsx:63` and `pages/new-bot/ui/new-bot-page.tsx:128`.

**`Panel`** (`shared/ui/panel.tsx`, new) absorbs `SidePanelFrame` at `pages/chat/ui/side-chat-panel.tsx:49` and the drawer chrome of the changes panel.

```tsx
type PanelProps = {
  title: string
  actions?: ReactNode
  variant?: "overlay" | "docked"
  onClose: () => void
  children: ReactNode
}
```

**`Composer`** (`shared/ui/composer.tsx`) drops from 20 props to 12. The six optional callbacks and three implicit slots become explicit composition:

```tsx
type ComposerProps = {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  busy: boolean
  onStop: () => void
  label: string
  placeholder: string
  canSend: boolean
  above?: ReactNode // trays, attached files, the queue
  toolbar?: ReactNode // mode pills, model picker, context ring, attach
  trailing?: ReactNode // anything right of the toolbar
  className?: string
}
```

Removed: `suggestion`, `sendLabel`, `onCycleApproval`, `attach`, `onPaste`, `onLongPaste`, `history`, `tags`, `actions`, `children`. Paste and history behaviour moves into `useComposer` in `features/attachments/model/use-composer.ts`, which already owns attachment state, so the field stops taking callbacks it forwards to a hook it does not use.

**`SidebarRow`** (`app/shell/sidebar-row.tsx`, new) absorbs the four divergent copies of the row class (`app/layout/app-shell.tsx:80`, `:85`, `:338`, `app/layout/bot-roster.tsx:73`, `:236`, `app/layout/project-nav.tsx:38`, `app/layout/sidebar-rows.tsx:34`), which differ only in `pl-[7px]` versus `pl-3!`, `size-3.5` versus `size-4`, and `mx-[5px]` versus `mx-1.5`.

```tsx
type SidebarRowProps = {
  to: string
  icon: ReactNode
  label: string
  variant?: "default" | "new" | "header"
  leading?: ReactNode
  actions?: ReactNode
}
```

**`MessageBubble`** (`entities/timeline/ui/message-bubble.tsx`, new) absorbs the chat's user bubble at `pages/chat/ui/chat-page.tsx:206` and the room's at `pages/rooms/ui/room-page.tsx:466`. They are the same object with a different `max-w`, radius and background.

```tsx
type MessageBubbleProps = {
  tone: "user" | "bot"
  width?: "75" | "80"
  children: ReactNode
  className?: string
}
```

**Chip family.** `Badge` keeps its variants and absorbs `stash-chip` and the inline variant of `StatusChip`. `Tag` keeps `{ kind, name, onRemove }` and absorbs `features/chat-link/ui/chat-link-tag.tsx`. `StatusChip` keeps one shape, `{ tone: "neutral" | "running" | "success" | "failure" | "warning" | "info", variant: "inline" | "pill", children }`, and `StatusDot` lives beside it, once.

**Entity actions.** `entities/bot/actions/` and `entities/project/actions/` each export `BotMenu` and `ProjectMenu` as `{ entity, align?, onRemoved? }`. `app/layout/app-shell.tsx:264` and `:277` delete their inline `alert.confirm` flows, `app/layout/bot-roster.tsx` and `app/layout/project-nav.tsx` delete their context menus, and `features/manage-project/ui/project-menu.tsx` is one of the two call sites instead of a third implementation.

## 4. Token and style rules

One scale per dimension. Anything off the scale is a defect, not a style choice.

**Spacing.** A 4px grid, four roles, no seventh step: `2` (inside a control), `4` and `8` (between controls), `12` and `16` (between groups), `24` and `32` (between sections). Ban `gap-2.5`, `gap-5`, `gap-7`, `gap-9` and the arbitrary values `gap-[18px]`, `gap-[2.5px]`, `mx-[5px]`, `py-[5px]`, `pl-[7px]`, `pl-[11px]`, `pl-[13px]`, `px-[calc(--spacing(3)-1px)]` and its six variants. A row's inset comes from `SidebarRow`, not from a per-callsite padding.

**Radius.** Five steps, all derived from `--radius: 0.625rem`: `sm` 6px (chips, `kbd`, inline code), `md` 8px (inputs, menu items, small buttons), `lg` 10px (cards, popovers, dialogs), `xl` 14px (composer, panels, message bubbles, large surfaces), `full` (pills, dots, icon buttons). Fold `--composer-radius` and `--radius-user-message` into `xl`, and delete `--app-inset-radius`. Delete every arbitrary radius (`rounded-[12px]` seven times, `[8px]` five, `[6px]` three, `[10px]`, `[14px]`, `[2px]`, `[1.5px]`, `[0.25rem]`, `[0.625rem]`) and the two `calc(var(--radius) - Npx)` variants. Nested surfaces use outer radius equals inner radius plus padding.

**Type.** Five steps. `text-2xs` 11px for meta and uppercase labels at `0.05em` tracking; `text-xs` 12px for dense controls, code and timestamps; `text-md` 13px as body, the app default; `text-sm` 14px for row and section titles; `text-lg` 18px for page titles, owned by `PageHeader`. Retire `text-3xs` (10px) and `text-4xs` (9px) with the counts they sit on, and retire every arbitrary size: `text-[14px]/5` seven times in the sidebar, `text-[13px]` six, `text-[13.5px]/4`, `text-[15px]`, `text-[28px]`, `text-[30px]`, `text-[34px]`. Line height is unitless only: 1.5 body, 1.3 headings, and no `leading-none` or `leading-tight` on anything that can wrap.

**Colour.** The surface stays one tone with washes, per `docs/interface.md`. The set is: surfaces `background`, `app-shell`, `app-content`, `card`, `popover`, `control`, `composer-surface`; washes `hover`, `hover-strong`, `selection`, `selection-hover`, `selection-emphasis`, `accent-tint`; ink `foreground`, `muted-foreground`, `text-tertiary`; lines `border`, `border-light`, `border-heavy`, `input`, `ring`, `surface-border`, `app-inset-border`; state `success`, `warning`, `warning-text`, `info`, `info-foreground`, `destructive`, `status-{success,failure,neutral}`, `skill`; brand `brand`, `brand-text`, `link`; chat `user-message`, `chat-code-surface`, `composer-focus-border`. Literals are banned in components; the three exceptions are the colour picker's gradient stops, the appearance presets, and the macOS traffic lights in `pages/chat/ui/agent-screen.tsx`. Two `rgb(0 0 0 / N)` shadows in `shared/ui/{button,switch}.tsx` move onto `--app-shadow-*`.

**Motion.** Four durations and two curves replace ten: 100, 150, 200 and 250ms, `ease-out` or `--ease-emphasized`. Delete `duration-75`, `-120`, `-180`, `-300` and `-500` on UI chrome. Every `animate-in` gets `motion-reduce:animate-none`, which only a handful of the animated surfaces carry today.

## 5. Ticket sequence

T1 through T3 are strictly sequential. After T3, **Thread A** owns `app/`, `entities/` and `features/`; **Thread B** owns `pages/`. No ticket crosses that line, so the two threads never touch the same file. T8 is the one sweep and it runs alone, split by directory the same way.

| #   | Ticket                                                                                                                                                                                                     | Files                                                                                                                                                                                                                                                            | Owner | Depends on    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------- |
| T1  | Token base: five radius, five type, four duration steps; delete the unused tokens and `--color-text-secondary`                                                                                             | `app/styles/index.css`, `shared/ui/{button,badge,input,dialog,dropdown-menu,popover,sheet,select,tooltip}.tsx`                                                                                                                                                   | A     | none          |
| T2  | Deletions: the six dead modules and the helper chain they leave orphaned                                                                                                                                   | `shared/ui/{handoff-beam,empty,hover-card,scroll-area,spinner,brand-mark}.tsx`, `shared/lib/handoff-beam/{random,spring}.ts`, `shared/hooks/{use-visible-loop,use-element-size,use-bjork-tone}.ts` with `use-visible-loop.test.tsx`, `shared/ui/live-region.tsx` | B     | none          |
| T3  | New primitives: `PickerPill`, `PageBody`, `Panel`, `MessageBubble`, `SidebarRow`, and the `Composer` prop cut                                                                                              | `shared/ui/{picker-pill,page-body,panel,composer}.tsx`, `entities/timeline/ui/message-bubble.tsx`, `app/shell/sidebar-row.tsx`                                                                                                                                   | A     | T1            |
| T4  | Chat split plus the five feature folds, and both message bubbles onto `MessageBubble`                                                                                                                      | `pages/chat/**`, `pages/rooms/ui/room-page.tsx`                                                                                                                                                                                                                  | B     | T3            |
| T5  | Settings surfaces: `PageBody` adoption, `PageHeader` direct including the `SettingsHeader` alias, `bot-settings` `Section` removal, `card.tsx` onto `SettingsCard`, `auth-layout.tsx` off `vex-lockup.tsx` | `pages/settings/**`, `pages/bot-settings/**`, `shared/ui/{card,vex-lockup,auth-layout}.tsx`                                                                                                                                                                      | B     | T3            |
| T6  | Shell: roster and nav onto `SidebarRow` and entity actions; the two inline confirm flows deleted                                                                                                           | `app/layout/**`, `entities/bot/**`, `entities/project/**`                                                                                                                                                                                                        | A     | T3            |
| T7  | Pickers onto `PickerPill`; `ModelPicker` unchanged as the one engine and model API; entity `actions/`; `setting-pill.ts` onto the `Button` pill variant                                                    | `features/**`, `shared/ui/{quiet,schedule,timezone}-picker.tsx`, `shared/ui/setting-pill.ts`                                                                                                                                                                     | A     | T3, T6        |
| T8  | Mechanical sweep: radius, type and spacing class replacement across the tree, one directory per thread                                                                                                     | `pages/**` (B), `app/**` `entities/**` `features/**` (A)                                                                                                                                                                                                         | A + B | T1 through T7 |

T1 must land first because it changes the meaning of classes used in T4 through T7. T2 is independent and can run the same day: no file appears in both T1's and T2's lists, so the deletion ticket never collides with the token base. Do not start T8 until T4 through T7 have merged: a class sweep across files another branch is rewriting is a guaranteed conflict, and it is the only step in the list that is purely mechanical.

Verification per ticket: `bun run check` for the whole tree, and for T4 a manual pass on send, stop, queue, side chat, changes drawer and cold resume, since that split moves live scroll and composer controllers rather than markup.
