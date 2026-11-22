# Vex product rethink

Status: direction and first core-screen milestone approved, November 2026. Implementation has begun; later migration phases and contextual split-view behavior remain planned. Theme switching, presets, dither and grain support are required. Closing the sidebar must hide it completely, without a collapsed icon rail.

## Direction

Make Vex a calm workspace for delegating work, seeing what needs attention, and continuing conversations. Borrow Linear's hierarchy and interaction discipline, not its issue-tracker vocabulary or marketing layout.

Preserve the existing font families: Geist for UI/headings and Geist Mono for technical content. Preserve Vex's canonical orb and wordmark. Preserve dither, grain and existing texture support as user-selectable appearance options, independent of light/dark mode. Keep textures behind content with readable text, visible focus and static reduced-motion fallbacks; the quieter default must not remove these capabilities. The user's reference supplies the dark visual direction; it is not evidence that Linear's application uses every listed token.

The redesign covers the shared desktop/browser product renderer, every routed page, shared controls and overlays, and product entry/recovery pages. The public marketing site is a separate follow-up, not a prerequisite for the product redesign.

## Evidence and boundaries

Local sources inspected:

- `docs/interface.md`: current silver, single-sheet visual system; page widths; navigation, accessibility and motion invariants.
- `docs/architecture.md`: shared Electron/browser renderer and product ownership.
- `apps/desktop/src/renderer/routes/`: entry, home, inbox, conversations, projects, rooms, routines, bot settings and account settings routes.
- `apps/desktop/src/renderer/pages/home/ui/home-page.tsx`: greeting, Vector composer, attention link and bot shortcuts.
- `apps/desktop/src/renderer/pages/inbox/ui/inbox-page.tsx`: All, Needs you, Working, Replies and Tracking views; Desk and commitment sources.
- `apps/desktop/src/renderer/app/styles/index.css`: actual fonts, semantic tokens and layout/type foundations.
- `apps/desktop/src/shots/routes.ts`: screenshot coverage and layout/contrast assertions, including entry and recovery surfaces.
- `docs/design/frontend-coherence.md`: historical architecture audit, not proof that every listed problem remains today.

This is a source-informed proposal, not a completed visual or accessibility audit. No running app, authenticated Linear workspace, screen-reader flow or rendered contrast pair was tested for this plan. Phase 1 supplies those baselines before implementation.

### Primary-source research

Reviewed November 2026:

| Source                                                                                          | Application principle                                                                               | Vex adaptation                                                                                           |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| [Linear's redesign account, March 2024](https://linear.app/now/how-we-redesigned-the-linear-ui) | Align sidebar, headers, tabs and panels; stress-test complete view types across desktop and browser | Design the frame and a small layout family before individual pages                                       |
| [Inbox](https://linear.app/docs/inbox)                                                          | Prioritized attention, contextual detail, keyboard triage and snooze                                | Separate action-needed work from passive updates; preserve the selected item and list position           |
| [Display options](https://linear.app/docs/display-options)                                      | Consistent grouping, ordering and visible-property controls                                         | Standardize list toolbars; expose only useful, supported controls                                        |
| [Custom views](https://linear.app/docs/custom-views)                                            | Favorites and contextual previews reduce navigation cost                                            | Keep pinned destinations; prototype a detail preview where existing data supports it                     |
| [Search](https://linear.app/docs/search)                                                        | Distinguish global search, finding in a view and contextual commands                                | Retain command search; make its scope explicit rather than implying unsupported global transcript search |

The reference's 96px section gaps, 64–72px headlines and top navigation describe a marketing composition. They should not govern a working application. Linear itself has a sidebar and dense, structured app views.

## 1. Information architecture

### Durable app frame

Desktop: persistent sidebar, compact page header, optional view toolbar, main content, and an optional contextual detail panel. Avoid a permanent third column when it contributes nothing.

Sidebar proposal:

- Home: start or resume work.
- Inbox: work that needs a response, followed by updates.
- Routines: scheduled work across bots.
- Favorites: pinned bots, projects and rooms; keep existing destinations and actions reachable.
- Projects, Bots and Rooms: collapsible destination groups, with clear browse/create actions.
- Account menu: settings, setup progress and account actions.

Search is a persistent shell action with the current command shortcut. Settings replaces the sidebar with grouped local navigation and a clear return path, retaining today's navigation contract.

On narrow screens, preserve top-level mobile navigation. Details push into a full view with Back rather than squeezing three columns together. Keep desktop window controls, drag regions and browser history behavior native to their environments.

### Separate three questions

| Question                | Destination         | Show first                                                    | Reveal later                             |
| ----------------------- | ------------------- | ------------------------------------------------------------- | ---------------------------------------- |
| What should I do next?  | Home                | Resume work, ask Vector, compact attention summary            | Setup assistance and recent destinations |
| What needs my response? | Inbox               | Reason, relevant bot/project, request or failure, next action | Full conversation and technical details  |
| Where is my work?       | Bots/projects/rooms | Names, purpose, current state and recent context              | Configuration and administration         |

Home is not an analytics dashboard. Inbox is not an undifferentiated activity feed. Settings is not the primary route to ongoing work.

## 2. Shared layout family

These replace the current universal list-page column only after approval and an update to `docs/interface.md`.

| Layout        | Used for                                         | Structure                                                                    |
| ------------- | ------------------------------------------------ | ---------------------------------------------------------------------------- |
| Work overview | Home, project overview                           | Compact heading, one primary action, prioritized row sections                |
| Collection    | Bots, projects, routines, connection directories | Header, filter/search toolbar, consistent rows, optional details             |
| Triage split  | Inbox                                            | Selectable list plus contextual detail; full-width detail on narrow screens  |
| Conversation  | Bot chat, room                                   | Quiet header, readable transcript, stable composer; optional context/outline |
| Settings      | Global and bot settings                          | Local navigation, constrained reading column, grouped rows/forms             |
| Focused flow  | Sign-in, onboarding, create/edit                 | Narrow form, one clear next action, explicit progress and recovery           |

Prototype starting geometry: approximately 240px desktop sidebar, 44–48px header, 32–40px compact rows and 24px content gutters. Keep at least 44px touch targets. Use content-based collapse points, not those numbers as fixed constraints.

Chat retains its readable column. Settings remain constrained. Collections can use available width instead of inheriting a prose-sized column. Headers, toolbars and rows share alignment edges. Long labels wrap or have an accessible detail path.

## 3. Page-by-page redesign

| Surface                                     | Proposed experience                                                  | Information and actions                                                                                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home                                        | Work-first overview rather than a vertically centered welcome screen | Resume recent work, compact Vector composer, attention summary; setup guidance only when relevant; no fabricated productivity metrics                           |
| Inbox                                       | List/detail triage, Needs you first                                  | Clear reason, bot, contextual title, age and next action; Working, Replies and Tracking remain accessible; keep Desk tasks, notes and commitments represented   |
| Bot conversation                            | Transcript is the main surface                                       | Bot/thread identity, readable messages and tool progress, composer-adjacent queue/limit/offline states; hide verbose execution detail behind disclosure         |
| Thread navigation/bookmarks                 | Contextual navigation without losing the current conversation        | Search supported history, selected thread, unread state, bookmark destination; preserve drafts and scroll                                                       |
| Project                                     | Work overview with Conversations and Settings destinations           | Project/repository identity, named execution computer, recent chats and resume/create action; setup information secondary                                       |
| Rooms                                       | Shared conversation with clear participants                          | Room purpose, participants and message authors; membership/edit actions contextual, not a large permanent header                                                |
| Create room                                 | Focused form                                                         | Name, purpose and participants; validation inline; return to source on cancel                                                                                   |
| Bots directory/gallery                      | Distinguish installed bots from discovery                            | Installed bot name, purpose, state and last relevant activity; templates show capabilities and setup requirements; template preview before creation             |
| Create bot                                  | Minimal creation followed by optional configuration                  | Identity, purpose and required execution choice first; defer advanced fields without hiding safety implications                                                 |
| Routines                                    | Cross-bot operational list                                           | Name, bot, human-readable schedule, next run, enabled/paused state and available last outcome; detail shows instructions and history only where the data exists |
| Bot general settings                        | Identity and behavior editor                                         | Name, avatar, instructions, description; separate destructive actions                                                                                           |
| Bot engine settings                         | Execution configuration with a readable summary                      | Engine, model, named location, credential/connection readiness; preserve nondefault approval visibility                                                         |
| Bot memory                                  | Searchable knowledge list/editor                                     | Content, scope and available provenance; explicit save/delete outcomes                                                                                          |
| Bot skills                                  | Compact capability list                                              | Enabled state, purpose, configuration and source where supported                                                                                                |
| Bot tools/plugins                           | Connected capabilities, then available integrations                  | Connection status, scope, setup/reconnect/disconnect; honest external handoff state                                                                             |
| Bot routines                                | Same routine list, scoped to this bot                                | Same columns, editor and status language as global Routines                                                                                                     |
| Bot webhooks                                | Endpoint list and focused editor                                     | Name, enabled state and supported delivery details; credentials masked and revealed deliberately                                                                |
| Bot template publishing                     | Focused publication form and preview                                 | What will be shared, required fields and explicit publish/update action                                                                                         |
| Account/settings index                      | Predictable settings entry                                           | Account state and grouped destinations; avoid a second dashboard                                                                                                |
| Appearance                                  | Restrained preview and controls                                      | Preserve saved themes and font families; show look, light/dark, texture and advanced controls with progressive disclosure                                       |
| Notifications                               | Channel and attention preferences                                    | Label toggles by their enabled behavior; explain actual delivery constraints                                                                                    |
| Engines/models                              | Connection setup distinct from model choice                          | Connected first, available second; credential readiness, default choice and actionable failures                                                                 |
| MCP/plugins                                 | Searchable connections directory                                     | Connected services first; discovery secondary; clear permission scope and connection lifecycle                                                                  |
| Browser                                     | Browser capability setup                                             | Connection/availability and concrete setup or recovery action                                                                                                   |
| Computers                                   | Machine list and detail                                              | Named machine, local/cloud distinction, readiness, pairing and recovery; distinguish offline from missing credentials                                           |
| Projects settings                           | Project administration                                               | Reuse project identity/rows; open working project from here; avoid two competing creation flows                                                                 |
| Shared memory/skills                        | Same components as bot-scoped versions                               | Scope always visible; global edits distinguishable from per-bot edits                                                                                           |
| Permissions                                 | Understandable rules and audit                                       | Scope, rule effect, provenance and actual gate behavior; never imply that a presentation mode grants authority                                                  |
| People                                      | Existing account relationship management                             | Identity, supported relationship/access state and explicit actions; do not invent team/workspace collaboration                                                  |
| Security/API keys                           | Focused security management                                          | Masked credentials, explicit reveal/copy/revoke states and irreversible-action confirmation                                                                     |
| Advanced                                    | Secondary configuration                                              | Group related controls with plain descriptions; keep everyday controls out                                                                                      |
| Sign-in/sign-up                             | Quiet focused entry                                                  | Clear primary action, pending/failure feedback and preserved intended destination                                                                               |
| Onboarding                                  | Short, resumable first-value flow                                    | Explain current step and required vs optional setup; account-backed progress; return later from account/settings                                                |
| Download/invite/welcome/handoff/unreachable | Consistent product edge surfaces                                     | Clear identity, actual state and one useful next action; preserve auth and external handoff contracts                                                           |

Keep current URL destinations and search parameters working. Any new top-level directory route is explicit implementation work, not merely a sidebar label change. Existing compatibility routes should forward without dropping destination state.

## 4. Visual and component system

### Proposed dark direction

- Near-black canvas around `#08090a`; restrained `#0f1011` and `#161718` surfaces only when grouping or overlays require them.
- Quiet separators around `#23252a`; interactive edges and focus rings use independently verified accessible tokens rather than inheriting decorative hairlines.
- Primary and secondary readable text levels. The reference's darkest gray is not approved for small body copy without measuring its actual rendered pair.
- Acid lime `#e4f222` reserved for the primary action when one is present. Selection remains neutral; semantic warning/error colors retain their meaning and textual cues.
- 6px controls, up to 12px panels; pills only for genuinely compact tags. Remove redundant card-within-card framing.
- Preserve Geist and Geist Mono, existing native tracking and supported weights. Compact app headings rather than marketing-scale display type. Evaluate reading comfort in real chat content before changing the type scale.
- Preserve canonical Vex branding; ordinary task screens remain visually quiet rather than displaying atmospheric effects.

Map values through existing semantic variables and runtime theme derivation. Do not paste a parallel `--color-void` token system into components. Retain light mode and saved presets unless their removal is separately approved.

This deliberately proposes replacing the current silver accent and single-tone surface decisions. Update those specific decisions in `docs/interface.md` only when approved; retain its accessibility, navigation, consent and platform constraints.

### Shared components to design once

1. Shell navigation row, section label, favorite, account menu and contextual actions.
2. Page header, breadcrumb/context label, tabs and list toolbar.
3. Collection row, selection state, property cell, status indicator and detail panel.
4. Button/icon button, field, select/combobox, toggle, checkbox and segmented control.
5. Menu, tooltip, command palette, dialog, confirmation and toast.
6. Settings section, settings row, form control, helper/error text and save feedback.
7. Transcript message, tool activity, code/diff surface, attachment, composer and composer trays.
8. Empty/loading/partial-error/offline/permission-required states.

Reuse the current component stack and domain owners. Consolidate duplicated behavior while migrating its callers; avoid a new generic design-system layer beside the old one.

## 5. Micro-interaction specification

Use the existing motion curves and tokens. Timings below are target budgets to reconcile with implementation, not a second token table.

| Interaction            | Behavior                                                      | Guardrail                                                                                    |
| ---------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Row hover/focus        | Immediate or brief neutral emphasis; reveal secondary actions | Actions also available by keyboard and touch; no row movement                                |
| Selection/tab change   | Immediate selected state; preserve list scroll                | No animated delay before content becomes usable                                              |
| Menu/popover           | Short opacity/transform entrance, roughly 120–160ms           | Interruptible; Escape closes and focus returns                                               |
| Context panel          | Subtle opening transition, roughly 160–200ms                  | No repeated full-page entrance; narrow screens use route navigation                          |
| Copy/save result       | Small icon/text confirmation                                  | Persistent errors with retry; accessible announcement                                        |
| Composer send          | Immediate acknowledgement and stable draft ownership          | Keep text until accepted; preserve recovery on failure; no token-by-token entrance animation |
| Running tool/routine   | Stable label and elapsed status                               | Motion is supplementary; avoid endless attention-seeking pulses                              |
| Reversible list action | Update promptly with undo when supported                      | Never offer undo without real restoration semantics                                          |
| Loading                | Delay fleeting indicators; retain useful stale content        | Differentiate initial load, refresh and partial-source failure                               |
| Theme change           | Atomic color change                                           | Suppress mass color transitions and preserve pre-paint theme application                     |

Reduced motion makes navigation immediate and stops ambient loops. Prefer opacity/transform to layout animation; no decorative blur/stagger on high-frequency interactions. Do not apply a scaling press effect to every dense row.

## 6. Behavior and data boundaries

This is primarily a renderer redesign. Keep query/cache ownership, event ordering, permissions, auth, runner routing and side-effect semantics unchanged.

- Permission requests remain exact proposal-bound messages with the current reply contract; a pretty approval button cannot replace that contract without a separate permissions design.
- Never bulk-approve permission requests as an Inbox convenience.
- Retry after executed tools must preserve continuation semantics rather than repeating side effects.
- Unavailable computer states name the computer and the recovery action.
- Preserve deep links, pending requests, bookmarks, sign-in return destinations and onboarding progress.
- New previews, persisted view preferences, search scopes or history columns require a data-capability check. Hide unsupported properties instead of inventing activity or metrics.
- Keep existing filters/actions in the first redesign. Treat saved views, workspace-wide transcript search and expanded routine history as separately scoped enhancements.

## 7. Delivery sequence and gates

| Phase                    | Work                                                                                                                       | Completion criterion                                                                                                                                 |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Baseline and flow map | Inventory every route, overlay and state; capture populated and empty screens; trace Home → chat → needs-response → resume | Every route has an owner, current job, target layout and coverage entry; actual rendered baseline recorded                                           |
| 2. Design prototype      | New shell plus Home, Inbox and Chat; one settings page as a density check                                                  | Clickable core loop reviewed with realistic data, keyboard paths, narrow layouts and both themes; approve information hierarchy and accent direction |
| 3. Foundations           | Semantic colors, surfaces, shared headers/rows/controls and motion; align runtime theme derivation                         | Component state matrix passes contrast, focus, reduced-motion and theme tests; no font-family changes                                                |
| 4. Core work loop        | Shell, Home, Inbox, chat, thread navigation and rooms                                                                      | Existing destinations, actions, drafts, focus and scroll survive; needs-response and recovery journeys pass                                          |
| 5. Work management       | Projects, bot directory/gallery/create and routines                                                                        | Global/scoped lists share behavior; empty, populated, failed and offline states reviewed                                                             |
| 6. Configuration         | All bot settings, all account settings, onboarding and entry/recovery surfaces                                             | No orphaned old-style route; connection, consent and security semantics preserved                                                                    |
| 7. System QA and rollout | Complete screenshots, interaction tests, performance and accessibility checks                                              | Route/state matrix complete; regressions resolved; stage rollout using existing rollout infrastructure or an explicit release plan                   |

Implement each phase as a reviewable slice. Do not rewrite every leaf page before the shell and core loop are validated. Do not change server contracts to make a prototype look convincing.

## 8. Verification plan

- Extend the existing screenshot route inventory with missing onboarding, overlay, populated-list and error fixtures. Current empty fixtures alone cannot validate dense working screens.
- Update geometry assertions alongside approved layout changes, retaining clipping/overflow/contrast checks rather than weakening them to force a pass.
- Test wide and narrow supported layouts, 320px reflow, 200% zoom, long names, long code blocks, large lists, empty accounts and partial network failures.
- Walk keyboard-only flows: command search, list selection, open/close detail, send, answer a question, recover a failure, save settings and return to chat. Test focus restoration and editable-field shortcut isolation.
- Test screen-reader names, roles and announcements; verify reduced motion and forced-colors behavior.
- Run focused component/model tests per slice; use `bun run shots` for the completed visual migration and inspect the images as well as metrics. Run the repository gates before any requested commit/push.
- Measure transcript scrolling and interaction responsiveness before/after with realistic histories. Avoid adding a large animation dependency for cosmetic transitions.

The initial planning pass ran no implementation checks. Implementation verification is reported with each delivered slice; the remaining migration phases require the full route/state matrix above.

## Approval points

Recommended defaults:

1. Adopt the midnight palette with one restrained lime primary action, preserving Geist, Vex branding and saved theme compatibility.
2. Keep Home as the landing page, redesigned around starting/resuming work; make Inbox the focused attention destination.
3. Approve the shell + Home + Inbox + Chat prototype before migrating the rest of the product.

These are proposals, not recorded product decisions. The existing user edit to `appearance-page.tsx` is outside this planning change and must remain intact.
