# Skill triggers and invocation

Read when planning, designing domains/modules, reviewing, debugging, choosing tests, integrating models, researching, writing specs/tickets, polishing UI, or changing agent workflows. The five always-applicable code triggers remain in [AGENTS.md](../../AGENTS.md).

Skills marked **user-invoked** cannot be auto-loaded. Only the user can run them with `/name`; ask them to do so when the trigger applies. These restrictions also apply when another skill recommends one.

## Engineering and workflow

- `typesafe-ai`: load when calling TypeSafe/System One models, writing typed questions or state, or replacing a prompt-and-parse step.
- `code-review`: load before reviewing a branch or PR against a fixed point; runs Standards and Spec as separate axes. For renderer or UI diffs, also ask the user to run `/interface-review`.
- `codebase-design`: load before designing a module interface or choosing a seam; use its shared deep-module vocabulary.
- `diagnosing-bugs`: load when a bug or regression resists a first look; build a tight red feedback loop first.
- `domain-modeling`: load when changing domain language or recording a hard-to-reverse decision; use [domain docs](domain.md) for the existing documentation homes.
- `grilling`: load when sharpening an undecided plan or design; one round of questions at a time, each with a recommendation.
- `implement`: **user-invoked** (`/implement`), when building work from a spec or ticket. Ask before committing and use the `commit` skill.
- `improve-codebase-architecture`: **user-invoked** (`/improve-codebase-architecture`), when surveying deepening opportunities.
- `pr`: load when writing a PR body; Summary, Evidence, Merge Danger.
- `prototype`: load to answer a design question with throwaway code; keep prototypes off the generated route tree.
- `research`: load to delegate primary-source reading to a background agent.
- `retro`: **user-invoked** (`/retro`), when improving the agent environment after a session.
- `setup-matt-pocock-skills`: **user-invoked** (`/setup-matt-pocock-skills`), when changing the issue tracker, triage labels or domain-doc layout. The generated-file guardrail in AGENTS applies.
- `setup-ts-deep-modules`: **user-invoked** (`/setup-ts-deep-modules`), when wiring dependency-cruiser. Its template detects Bun through `bun.lockb` (Vex has `bun.lock`) and would mark all of `src/` private. Write rules from each package's `exports` allowlist instead.
- `tdd`: load when building a feature or fixing a bug test-first; one red-green slice at a time.
- `to-spec`: **user-invoked** (`/to-spec`), when turning a settled conversation into a spec.
- `to-tickets`: **user-invoked** (`/to-tickets`), when splitting a spec into tracer-bullet tickets.
- `triage`: **user-invoked** (`/triage`), when moving incoming issues through triage roles.
- `wayfinder`: **user-invoked** (`/wayfinder`), when planning work too large for one session whose route is still foggy. Ask before pushing any research branch.
- `writing-for-agents`: load when writing or editing a skill or agent-instruction document; use its context pointers and pruning guidance.

## Interface and motion

[Interface decisions](../interface.md) override generic skill defaults. Exact typography, semantic tokens, curves, durations and reduced-motion implementation live in renderer styles/theme code, not a copied values table. Preserve Vex's semantic token names and existing motion curves; consult [constraints](../constraints.md) before crossing runtime/security boundaries.

- `animate`: load when building a new animation; choose properties, curve, duration and easing explicitly, following Vex's interface decisions and implemented tokens.
- `animate-expo`: reference for React Native and Expo motion. Vex has no Expo surface; use it only for Expo work.
- `animation-performance`: load when motion drops frames or misses a frame budget; diagnose compositor versus main-thread work before changing values.
- `better-accessibility`: load when checking accessibility against WCAG criteria; Vex's interface accessibility decisions remain authoritative.
- `better-colors`: load when building or checking a colour token system; use Vex's semantic variables, not the skill's token names.
- `better-interface`: load for a ranked whole-interface review across accessibility, layout, writing, typography, colour and polish; routes to the six `better-*` skills.
- `better-layout`: load when reviewing grouping, alignment, reading order, responsive structure and logical properties.
- `better-typography`: load when setting type scale, wrapping, truncation and font features; preserve Vex's implemented type scale over skill defaults.
- `better-ui`: load for surface, icon and motion polish with exact values; use Vex's implemented curves and tokens.
- `better-writing`: load when writing or reviewing interface copy, errors, empty states and confirmations.
- `choreograph`: load when several elements animate together; one entrance per container. For a single element use `review-animations` (user-invoked) or `animation-performance` instead.
- `improve-animations`: load to audit renderer motion and produce a prioritized plan; it writes `plans/` into the checkout unless run in an isolated worktree.
- `interface-review`: **user-invoked** (`/interface-review`), when reviewing a diff for interface regressions.
- `mobile-native`: reference for phone-web behavior. Vex is a desktop app; use it only for web surfaces.
- `review-animations`: **user-invoked** (`/review-animations`), when reviewing an animation or motion diff.

## Skill storage

Repository skills live in `.agents/skills/`, symlinked into `.claude/skills/`. `skills-lock.json` pins vendored sources; project-owned skills such as `code-conventions` are not in it. Use [issue-tracker operations](issue-tracker.md) and [triage labels](triage-labels.md) for project-specific workflow details.
