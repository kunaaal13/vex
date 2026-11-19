# Interface decisions

Read before changing Vex's visual language, navigation, chat interactions, accessibility, motion, or brand. See [setup](../README.md), [architecture](architecture.md), [runtime constraints](constraints.md), and [deferred work](cross-cuttings.md). These are product decisions, not a claim that every surface already conforms.

## Surface and theme

- Vex is one cool-grey sheet separated by hairlines, not stacked tonal cards. Sidebar, shell, and content share a page tone; depth stays shallow. Silver expresses identity, while state reads through words, shape, and weight.
- Body and headings share a voice; code uses monospace. Preserve native font tracking and real weights. Size utilities must be recognized by the class merger or a text-colour class can silently remove the size.
- Stylesheet defaults and runtime theme derivation must agree; an unchanged default theme uses the stylesheet directly, and a test holds the two to the same values. Derive washes from the chosen surface and ink. Hover fill, control fill, and input border have distinct meanings; on-fill ink is not page text. Surfaces are solid colours so content keeps an opaque backdrop over the ambient texture; states stay washes.
- Text has two levels, primary and secondary, and both clear AA on every fill they can land on. A control's own edge and the focus ring clear 3:1, and so does a slider thumb's edge against the track it rides; dividers stay hairlines.
- The focus ring is one thing, not a per-component choice: 2px, one pixel outside a filled control and inset inside a clipped container, in `--ring`, so no control has a weaker ring, a narrower one, or none. A bordered field rings inset in the foreground instead: `--ring` and `--input` are the same colour, so a `--ring` outline inside a field is a ring against its own edge (1.04:1). The foreground clears 3:1 on the field's fill on every look, and on that border in Vex's own look. Components spend `focus-ring`, `focus-ring-inset` and `focus-ring-field` rather than a ring width, offset or alpha of their own.
- A look is one click: each preset carries both variants plus a matching code theme, and choosing it sets all three. Texture is a separate axis from light and dark (plain, dot grid, dithered), drawn in the theme's own ink and faded out before it reaches text.
- Preserve semantic hues when readable, otherwise move toward a contrasting extreme. Current derivation checks the shipped presets in both variants, not every custom-theme combination; the Contrast slider is not a conformance guarantee.
- Floating menus need their own near-solid surface because ancestor blur is unreliable. Glass belongs on elements floating over a scene, not scrolling content. Overlays share one surface and motion language.
- Apply saved themes before first paint. Native icons follow OS appearance; Linux native chrome stays system-themed independently of the page. Preserve platform window conventions and usable sidebar traffic-light space.

## Navigation and conversation

- Keep the app frame durable. Settings replace the sidebar with local navigation and an explicit way back; bot settings return to that chat. On phones, top-level tabs remain the base and chats, rooms, and settings sections push over them; directional route transitions stay phone-specific.
- One page column. List and settings pages share 48rem with `px-4 pt-12 pb-16 sm:px-6 sm:pt-16`; form pages narrow to 36rem; chat and rooms use the chat column. A page never picks its own width, and the column does not move when navigation changes screens.
- One list surface. A group of rows is `SettingsSection` over `SettingsCard` (or `SettingsList`) at the card radius: a screen that draws its own divide-y `<ul>` with another corner or another fill is a different list. Row titles, the space under a field's label, and an inline failure line each have one size, shared through `SettingsRow`, `FormControl` and `FieldErrors`.
- A row carries one mark. A plain glyph sits at text size in the muted ink and has no box, because a box around an outline glyph is a second border in a list that is already hairlines. A tile is only for a brand mark — a provider's, an app's or a site's own picture — and every tile is `SettingsLogo`, one size (§32px) with one ring, so unlike logos share a silhouette. A person's mark is the same tile, round. An unknown provider falls back to its own initial, never to one glyph shared by several providers.
- Home is the one exception to the page insets, and only vertically: its hero centres in the window instead of starting under a fixed top inset, so the section owns `pt-12 pb-[max(3rem,10vh)]`. The column and the side gutters are the shared ones. Any other difference in insets is drift.
- Preserve thread, request, and bookmark destinations through links and sign-in. OS links and notifications enter the same history as in-app navigation. Advanced settings stay reachable through Advanced without crowding the primary list.
- Command search is an alternate path to navigation, current-bot chats, and asking Vector. Pinned, grouped, and hidden bots retain access to their actions. Attention badges count work needing the user, not activity.
- An all-clear inbox is calm. Delay short loading messages to avoid flashes; long-running work has visible status and elapsed time. Keep stale useful content on refresh failure and keep the conversation usable when auxiliary details fail.
- Recovery follows the cause: configuration failures lead to settings, transient failures offer retry, and replies whose tools already ran offer continuation rather than repeating side effects. Keep a copyable failure reference.
- Queue, limit, and resume states sit beside the composer with explicit actions. Offline controls name the computer to start. A permission ask is a message in the conversation that states the exact call and the rule it would save, ends by naming the reply that approves it, and expires after 30 minutes; only a bare yes or no counts, so the ask never promises a control it does not have. Question, secret and handoff cards are the only cards left, and a question card marks its answer, decline or expiry once it closes.
- A bookmark outside loaded history loads its turn or offers retry. Composer trays wrap at narrow widths; row actions remain discoverable on touch. Advanced Mode changes presentation, not permissions, and keeps nondefault approval and selected execution locations visible.

## Keyboard, touch, and motion

- Focus order is sidebar → header → conversation → outline → trays → composer. The outline uses roving focus; Escape returns to its invoking mark, and sending returns to the editor. A menu claiming an editor key must prevent duplicate handling.
- Keep focus indicators inside clipped controls when necessary. A stalled GPU effect must never hide focusable controls. Coarse-pointer controls retain 44 CSS-pixel hit areas even when their icons are small; input text must avoid mobile focus zoom.
- Motion is decorative. Reduced motion makes navigation jumps immediate and stops CSS, GPU, pointer-response, and native-icon loops rather than relying on a CSS-only override.
- Ambient fields become static on narrow screens or reduced motion, clearing any lit cursor halo. Stop their loop when hidden, offscreen, or unfocused after the halo settles. Preserve the 2D fallback; a failed WebGL attempt may require a fresh canvas.
- Reserve metal effects for one or two hero elements, pause their shared clock on lost window focus, and allow an initial still frame. Metal composer styling requires its own opt-in as well as Advanced Mode. Ordinary avatars avoid the GPU path; animated ones pause offscreen and under reduced motion.
- Native icon animation is hover-only. Reduced motion, missing native helpers, or denied Accessibility permission yield a static appearance-aware icon; permission is never required just to use Vex.

## Brand

- The identity is the point-cloud orb, also Vector's face. Reuse canonical geometry rather than drawing approximations. The bare mark has no tile; native app icons add a platform tile.
- The wordmark is traced outline data: substituting a font silently changes its letterforms. Preserve its canonical paths; decorative lockups do not supply a control's accessible name.
- App/site orb geometry, appearance-aware ink, favicon, social art, wordmark, and the Worker's server pages draw one mark; native tiled/adaptive icons remain desktop-specific.
- The marketing hero renders that mark's silhouette and dot field in liquid metal: the site's one metal element, still for reduced motion and replaced by the 2D orb without WebGL2. The app keeps the point-cloud orb.
