# Frontend coherence

Read-only audit of `apps/desktop/src/renderer` at `2afde517`, with `docs/interface.md` and `docs/architecture.md` binding. It maps the renderer, ranks deletions, names the APIs to collapse onto, fixes one scale per dimension, and sequences the work so two threads run at once without touching the same file.

Counts below are `.ts`, `.tsx` and `.css` with tests, excluding `routeTree.gen.ts`: `app/` is 3,440 (1,038 of it stylesheet), `shared/` 24,322 not 23,938.

The import graph is already clean: no same-layer cross-slice or upward import, all 35 slices have an `index.ts`, and only two route files reach past one (`pages/inbox/search.ts`, `pages/bot-gallery/search.ts`). The incoherence is ownership, duplication and drift: ~1,900 lines of navigation in `app/layout`, a 72 file `shared/ui` with no ordering rule, seven hand written page shells, one 1,962 line `chat-page.tsx`, five sidebar row strings for one row, two diverging user bubbles, and 1,048 lines kept alive by one unimported component.

## 1. Current structure, and the target

```mermaid
graph TD
  routes["routes/ · 37 files · 553 lines · 12 route shells"] --> app
  app["app/ · 3,440 lines · frame plus app wide navigation<br/>layout 2,355 production lines across 12 modules · styles 1,038"]
  app --> pages
  app --> features
  pages["pages/ · 22,050 lines · 12 slices<br/>chat 5,069 (chat-page.tsx 1,962) · settings 4,582 · bot-settings 4,495"]
  pages --> features
  pages --> entities
  features["features/ · 6,179 lines · 19 slices, six with one consumer"]
  features --> entities
  entities["entities/ · 3,122 lines · bot, project, routine, timeline"]
  features --> shared
  pages --> shared
  entities --> shared
  shared["shared/ · 24,322 lines<br/>api 35 · auth 3 · hooks 57 · lib 68 · ui 72 (68 direct, 4 in effects/)"]
```

Two reads matter. First, `app/layout` is legitimate App composition, since app wide layout belongs in `app`, but 1,900 of its 2,355 lines are navigation, not frame. That content earns its place; what it lacks is one owner, which is why one sidebar row exists five times and three modules each build a context menu. Second, `shared/ui` is a bucket, not a layer: primitives, layout, domain pickers and one 827 line `prompt-editor` share a folder with no rule. Pickers for a routine's quiet hours are not infrastructure.

Target, by layer:

| Layer       | Contents                                                                                                                                                                                                                                                                               | Rule enforced                                     |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `app/`      | `shell/` (frame, sidebar rows, title bar, mobile tabs, palette), `styles/`, providers, router                                                                                                                                                                                          | app wide composition; no entity rules             |
| `pages/`    | 12 slices, one route each                                                                                                                                                                                                                                                              | anything with one consumer stays here             |
| `features/` | 13 slices: the current 19 minus the six folded in section 2. `role-draft`, `attachments`, `add-project`, `ask-vector`, `chat-actions`, `chat-outline`, `contextual-greetings`, `find-in-chat`, `manage-project`, `memory-history`, `model-picker`, `project-git`, `start-project-chat` | two or more consumers, or an app wide action      |
| `entities/` | `bot`, `project`, `room`, `routine`, `timeline`, each with `model/`, `ui/`, `actions/`                                                                                                                                                                                                 | the entity owns its row, menu, confirm and status |
| `shared/`   | `api/`, `auth/`, `hooks/`, `lib/`, `ui/{primitives,layout,overlays}`                                                                                                                                                                                                                   | no business rules, no picker for a domain field   |

`room` is new because the shell deletes rooms and the room page edits them; two owners for one noun is why `app-shell.tsx:263` and `:276` carry confirms.

## 2. Deletions, ranked

Ranked by what the deletion buys: dead code first, then god files whose split removes the most collisions, then duplicates. "Zero consumers" means no reference in code or stylesheet.

| #   | Delete                                                                                                                                                                                                                                                                     | Lines | Replaced by                                                                                                                                                                                                          |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `shared/ui/handoff-beam.tsx` and the eight files it is the last consumer of: `shared/lib/handoff-beam/{random,spring,palette,tone}.ts`, `shared/hooks/{use-visible-loop,use-element-size,use-bjork-tone}.ts` with `use-visible-loop.test.tsx`, `shared/ui/live-region.tsx` | 1,048 | nothing. Zero importers of the beam, and each helper loses its last one with it                                                                                                                                      |
| 2   | `pages/chat/ui/chat-page.tsx` as one file                                                                                                                                                                                                                                  | 1,962 | `conversation.tsx` (scroll, controller, drafts), `timeline-view.tsx` (rows and grouping), `composer-dock.tsx` (composer, trays, strips, queue), `empty-state.tsx`, and a 120 line `chat-page.tsx` doing route wiring |
| 3   | `shared/ui/{empty,hover-card,scroll-area,spinner,brand-mark}.tsx`                                                                                                                                                                                                          | 233   | nothing; zero consumers for all five                                                                                                                                                                                 |
| 4   | `shared/ui/card.tsx`                                                                                                                                                                                                                                                       | 91    | `SettingsCard`; its one consumer is `pages/bot-settings/ui/secrets-card.tsx:15`, so the file dies in T10 after T5 repoints it                                                                                        |
| 5   | `features/approval-mode/`, `features/pinned-messages/`, `features/role-change/`, `features/chat-link/`                                                                                                                                                                     | 724   | `pages/chat/ui/`; each has exactly one consumer, `pages/chat/ui/chat-page.tsx`                                                                                                                                       |
| 6   | `features/code-changes/`                                                                                                                                                                                                                                                   | 784   | `pages/chat/ui/changes/`; single consumer                                                                                                                                                                            |
| 7   | `features/shortcuts-sheet/`                                                                                                                                                                                                                                                | 76    | `app/shell/shortcuts-sheet.tsx`; the shortcut opens from the shell                                                                                                                                                   |
| 8   | `shared/ui/setting-pill.ts` plus three local `PILL` constants in `features/project-git/ui/branch-picker.tsx:24`, `pages/chat/ui/chat-runner-picker.tsx:23`, `pages/chat/ui/chat-project-picker.tsx:32`                                                                     | 12    | `variant="pill"` on `Button`. Five importers, so the file dies in T10 after T4 and T5                                                                                                                                |
| 9   | `shared/ui/vex-lockup.tsx`                                                                                                                                                                                                                                                 | 29    | `shared/ui/brand-logo.tsx`, with `auth-layout.tsx:3` repointed in the same ticket                                                                                                                                    |
| 10  | The avatar status dot in `entities/bot/ui/status-dot.tsx`, or `StatusDot` in `shared/ui/status-chip.tsx`                                                                                                                                                                   | 62    | one `StatusDot` in `shared/ui/status-chip.tsx`, taking a `tone`                                                                                                                                                      |
| 11  | `pages/settings/ui/settings-layout.tsx:215` (`export const SettingsHeader = PageHeader`), an exported alias in use                                                                                                                                                         | 1     | `PageHeader` imported directly, removed in T6                                                                                                                                                                        |
| 12  | Seven matching page shell strings plus Settings' variant (`mx-auto ... px-4 pt-12 pb-16 sm:pt-16`), four widths, two bottom paddings, and Settings also differing in top and responsive side padding                                                                       | 0 net | `PageBody` (section 3)                                                                                                                                                                                               |
| 13  | `--color-text-secondary`: eight `text-text-secondary` class uses in six files plus the duplicate runtime key at `shared/lib/theme-tokens.ts:403`                                                                                                                           | 3     | `muted-foreground`; both hold the same value at `theme-tokens.ts:384` and `:403`. Classes and key migrate in the deleting commit                                                                                     |
| 14  | The second user message bubble at `pages/rooms/ui/room-page.tsx:466`                                                                                                                                                                                                       | 14    | `MessageBubble`; it is the same bubble the chat draws at `pages/chat/ui/chat-page.tsx:206` with a different width, radius and background                                                                             |
| 15  | Five tokens with zero consumers: `--color-chart-1` to `--color-chart-5`, `--color-status-open`, `--color-overlay-surface`, `--color-brand-mark-tile`, `--app-inset-radius`                                                                                                 | 8     | existing roles                                                                                                                                                                                                       |

Net: about 1,400 lines deleted outright and 1,580 moved. `--color-card-foreground`, `--color-popover-foreground` and `--status-merged` are **not** in the list despite earlier drafts: they have live consumers at `shared/ui/catalog-card.tsx:57`, `shared/ui/command.tsx:25` and `shared/ui/chat-markdown.css:163`.

## 3. Component APIs to collapse onto

Six APIs absorb twenty-one duplicated surfaces. Prop shapes are the contract, and each preserves what its call sites do.

**`PickerPill`** (`shared/ui/picker-pill.tsx`, new) absorbs the trigger half of `quiet-picker`, `schedule-picker`, `timezone-picker`, `watch-picker` and `approval-mode-picker`.

```tsx
type PickerPillProps = {
  label: string
  icon?: IconComponent
  summary?: string
  disabled?: boolean
  align?: "start" | "center" | "end"
  children: ReactNode // the popover body, unchanged per caller
}
```

**`PageBody`** (`shared/ui/page-body.tsx`, new) absorbs the eight shell strings and the `Section` width switch at `pages/bot-settings/ui/bot-settings-page.tsx:175`.

```tsx
type PageBodyProps = { width?: "form" | "list" | "wide"; children: ReactNode }
```

Widths resolve to `max-w-xl`, `max-w-3xl`, `max-w-4xl`. `PageHeader` keeps `{ title, description, action, align }` and becomes the only page title, folding the 28px, 30px and 34px variants at `page-header.tsx:34`, `home-page.tsx:63` and `new-bot-page.tsx:128`.

**`Panel`** (`shared/ui/panel.tsx`, new) absorbs `SidePanelFrame` at `pages/chat/ui/side-chat-panel.tsx:49` and the changes drawer chrome.

```tsx
type PanelProps = {
  title: string
  actions?: ReactNode
  variant?: "overlay" | "docked"
  onClose: () => void
  children: ReactNode
}
```

**`MessageBubble`** (`entities/timeline/ui/message-bubble.tsx`, new) absorbs both user bubbles.

```tsx
type MessageBubbleProps = {
  tone: "user" | "bot"
  width?: "75" | "80"
  children: ReactNode
  className?: string
}
```

**`SidebarRow`** (`app/shell/sidebar-row.tsx`, new) absorbs seven literals holding five distinct strings (`app/layout/app-shell.tsx:80`, `:85`, `:338`, `bot-roster.tsx:73`, `:236`, `project-nav.tsx:38`, `sidebar-rows.tsx:34`). The call sites need typed links, active state, a context menu trigger and collapsed labels, so the link arrives as router props, not a string:

```tsx
import type { LinkProps } from "@tanstack/react-router"

type SidebarRowProps = {
  link: Pick<LinkProps, "to" | "params" | "search" | "activeProps">
  icon: ReactNode
  label: string
  trailing?: ReactNode // faces, counts, a pin glyph
  variant?: "default" | "new" | "header"
  /** Wraps the row so a context menu can trigger on it, as project-nav does today. */
  menu?: (row: ReactElement) => ReactNode
}
```

**`Composer`** (`shared/ui/composer.tsx`). The prop cut is a later step, because `shared/ui/composer.tsx:154-195` forwards live editor behaviour and `pages/home/ui/vector-composer.tsx:188` passes its own send label. Step one adds a seam and removes nothing:

```tsx
// additive
type ComposerProps = { /* every existing prop */ toolbar?: ReactNode; busy?: boolean }
```

Step two, once all four callers (`pages/home/ui/vector-composer.tsx`, `pages/chat/ui/chat-page.tsx`, `pages/chat/ui/side-chat-panel.tsx`, `pages/rooms/ui/room-page.tsx`) and `shared/ui/composer.test.tsx` have moved, is:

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
  sendLabel?: string // kept: Home, chat and side chat each pass different words
  above?: ReactNode
  toolbar?: ReactNode
  trailing?: ReactNode
  className?: string
}
```

Removed only at step two: `suggestion`, `onCycleApproval`, `attach`, `onPaste`, `onLongPaste`, `history`, `tags`, `actions`, `children`. Paste, history and attach move into `useComposer`, which already owns that state.

**Chip family.** `Badge` absorbs `stash-chip` and the inline variant of `StatusChip`. `Tag` keeps `{ kind, name, onRemove }` and absorbs `features/chat-link/ui/chat-link-tag.tsx`. `StatusChip` keeps `{ tone, variant: "inline" | "pill", children }`, with `StatusDot` beside it, once.

**Entity actions.** `entities/{bot,project,room}/actions/` export `BotMenu`, `ProjectMenu` and `RoomMenu`, each `{ entity, trigger?: "context" | "button", onDeleted?: () => void }`, keeping what the call sites do: the `alert.confirm`, the mutation, the success message, the `onDeleted` callback, and the pin, archive and edit items. `app/layout/app-shell.tsx:262` (delete bot) and `:275` (delete room) move in whole, `features/manage-project/ui/project-menu.tsx:69` keeps its confirm and `Deleted <name>` toast, and the three context menus in `app/layout` become `menu={...}` props on `SidebarRow`.

## 4. Token and style rules

One scale per dimension. Migration order is part of the rule: a definition dies only in the commit that repoints its last consumer.

**Spacing.** A 4px grid, four roles: `2` inside a control, `4` and `8` between controls, `12` and `16` between groups, `24` and `32` between sections. Ban `gap-2.5`, `gap-5`, `gap-7`, `gap-9` and every arbitrary value from `gap-[18px]` to `pl-[13px]` and `px-[calc(--spacing(3)-1px)]`. Row insets come from `SidebarRow`, including the three collapsed left paddings.

**Radius.** Five steps from `--radius: 0.625rem`: `sm` 6px (chips, `kbd`, inline code), `md` 8px (inputs, menu items, small buttons), `lg` 10px (cards, popovers, dialogs), `xl` 14px (composer, panels, message bubbles), `full` (pills, dots, icon buttons). Fold `--composer-radius` and `--radius-user-message` into `xl` and delete `--app-inset-radius`. Delete every arbitrary radius (`rounded-[12px]` seven times, `[8px]` five, `[6px]` three, `[10px]`, `[14px]`, `[2px]`, `[1.5px]`, `[0.25rem]`, `[0.625rem]`) and the two `calc(var(--radius) - Npx)` variants. Nested surfaces use outer radius equals inner radius plus padding.

**Type.** Five steps. `text-2xs` 11px for meta and uppercase labels at `0.05em` tracking; `text-xs` 12px for dense controls, code and timestamps; `text-md` 13px as body; `text-sm` 14px for row and section titles; `text-lg` 18px for page titles, owned by `PageHeader`. Retire `text-3xs` (10px) and `text-4xs` (9px) where the count or gutter that carries them moves to 11px, and retire every arbitrary size: `text-[14px]/5` seven times in the sidebar, `text-[13px]` six, `text-[13.5px]/4`, `text-[15px]`, `text-[28px]`, `text-[30px]`, `text-[34px]`. Line height is unitless only: 1.5 body, 1.3 headings, and no `leading-none` or `leading-tight` on anything that can wrap.

**Colour.** One tone with washes, per `docs/interface.md`. The set is: surfaces `background`, `app-shell`, `app-content`, `card`, `card-foreground`, `popover`, `popover-foreground`, `control`, `composer-surface`; washes `hover`, `hover-strong`, `selection`, `selection-hover`, `selection-emphasis`, `accent-tint`; ink `foreground`, `muted-foreground`, `text-tertiary`; lines `border`, `border-light`, `border-heavy`, `input`, `ring`, `surface-border`, `app-inset-border`; state `success`, `warning`, `warning-text`, `info`, `info-foreground`, `destructive`, `status-{success,failure,merged,neutral}`, `skill`; brand `brand`, `brand-text`, `link`; chat `user-message`, `chat-code-surface`, `composer-focus-border`. Literals are banned in components; the three exceptions are the colour picker's gradient stops, the appearance presets, and the macOS traffic lights in `pages/chat/ui/agent-screen.tsx`. The two `rgb(0 0 0 / N)` shadows in `shared/ui/{button,switch}.tsx` move onto `--app-shadow-*`.

**Motion.** Four durations, two curves: 100, 150, 200 and 250ms, `ease-out` or `--ease-emphasized`. Delete `duration-75`, `-120`, `-180`, `-300` and `-500` on UI chrome. Every `animate-in` gets `motion-reduce:animate-none`.

## 5. Ticket sequence

The split is by **file ownership**, not layer: **Stream A** owns `shared/**`, `app/**` and `entities/**`; **Stream B** owns `pages/**`. A row writes into `features/**` only when the other stream has no ticket open there, and that handoff is a declared dependency. No two rows that can run at once share a file.

| #   | Ticket                                                                                                                                                                                                             | Files                                                                                                                                                                                                                                                                                                   | Owner | Depends on     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------------- |
| T1  | Token base: five radius, five type, four duration steps; migrate the eight `text-text-secondary` uses and the runtime key in the same commit, then delete the duplicate; delete only the five zero consumer tokens | `app/styles/index.css`, `shared/ui/{button,select,segmented-control,badge,input,textarea,settings-panel,dialog,dropdown-menu,popover,sheet,tooltip,command}.tsx`, `shared/lib/theme-tokens.ts`, `features/model-picker/ui/model-picker.tsx`, `features/attachments/ui/{attachment-chip,html-views}.tsx` | A     | none           |
| T2  | Delete the beam and its eight helper files, the five unreferenced modules and `vex-lockup.tsx`, repointing `auth-layout.tsx`                                                                                       | `shared/ui/{handoff-beam,empty,hover-card,scroll-area,spinner,brand-mark,vex-lockup}.tsx`, `shared/ui/live-region.tsx`, `shared/lib/handoff-beam/*.ts`, `shared/hooks/{use-visible-loop,use-element-size,use-bjork-tone}.*`, `shared/ui/auth-layout.tsx`                                                | A     | none           |
| T3  | Additive primitives and entity actions: `PickerPill`, `PageBody`, `Panel`, `MessageBubble`, `SidebarRow`, the `Composer` seam. Nothing removed                                                                     | `shared/ui/{picker-pill,page-body,panel,composer}.tsx`, `entities/timeline/ui/message-bubble.tsx`, `entities/{bot,project,room}/actions/*`, `app/shell/sidebar-row.tsx`                                                                                                                                 | A     | T1             |
| T4  | Chat split, the five folds, and the approval picker plus both chat picker triggers onto `PickerPill`; both message bubbles onto `MessageBubble`                                                                    | `pages/chat/**`, `pages/rooms/ui/room-page.tsx`, `features/{approval-mode,pinned-messages,role-change,chat-link,code-changes}/**`                                                                                                                                                                       | B     | T3             |
| T5  | Bot settings: routine form and watch picker onto `PickerPill`, `PageBody` and `PageHeader` adoption, `Section` removal                                                                                             | `pages/bot-settings/**`                                                                                                                                                                                                                                                                                 | B     | T3             |
| T6  | Six more page shells onto `PageBody`, plus the settings layout variant and the `SettingsHeader` alias removed from it                                                                                              | `pages/{inbox,bot-gallery,project,routines,new-bot,rooms}/**`, `pages/settings/ui/*.tsx`                                                                                                                                                                                                                | B     | T3             |
| T7  | Shell adoption: `SidebarRow` and the entity menus across the nav, with confirms and toasts intact; `branch-picker` and `project-menu` onto the entity actions                                                      | `app/layout/**`, `features/{project-git,manage-project}/**`                                                                                                                                                                                                                                             | A     | T3             |
| T8  | Move the four `Composer` callers onto the seam, passing `toolbar` instead of the callback props; `composer.tsx` untouched                                                                                          | `pages/{home,chat,rooms}/**`                                                                                                                                                                                                                                                                            | B     | T4, T5         |
| T9  | `Composer` prop cut: delete the ten props T8 emptied, and update the test with them                                                                                                                                | `shared/ui/composer.tsx`, `shared/ui/composer.test.tsx`                                                                                                                                                                                                                                                 | A     | T8             |
| T10 | Retire the migrated shims, then sweep `shared/**`, `app/**`, `entities/**`, `features/**`                                                                                                                          | `shared/ui/{card,setting-pill}.tsx`, `shared/**`, `app/**`, `entities/**`, `features/**`                                                                                                                                                                                                                | A     | T4, T5, T7, T9 |
| T11 | The class sweep for `pages/**`                                                                                                                                                                                     | `pages/**`                                                                                                                                                                                                                                                                                              | B     | T4, T5, T6, T8 |

T1 and T2 can run the same day: no file is in both lists. T3 is additive, so T4 through T8 cannot break on a vanished prop. T7 and T4 write into disjoint `features/` folders, so they run at once. T10 waits for the migrations and T9 so the sweep avoids moving props.

Acceptance checks per ticket, replacing any claim that nothing changes:

- T1: every deleted definition has zero references at the merge commit, `text-text-secondary` appears nowhere, and both themes resolve to the same ink as `main`.
- T4: send, stop, queue, side chat, changes drawer, cold resume and both bubbles behave as on `main`, with focus order holding.
- T5: the routine form saves a quiet window, schedule and timezone as today.
- T7: a project or bot row navigates with typed params, its context menu opens on it, delete bot and delete room confirm then remove and toast, and `⌘B` hides labels.
- T8 and T9: Home reads "Ask Vector" and "Queue for Vector", chat reads "Send" and "Queue", a 32 KB paste still becomes a file, ArrowUp still recalls history.

Per ticket: `bun run check` and `bun run build`, which catches a token deleted under a live consumer.
