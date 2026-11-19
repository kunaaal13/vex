# Working in Vex

## Read for the task

- **Ownership and wiring:** use [docs/architecture.md](docs/architecture.md) to locate the affected owner and source. Update the map when ownership or entry points change.
- **Runtime, security, desktop or compatibility:** read the relevant section of [docs/constraints.md](docs/constraints.md) before changing these boundaries.
- **Permissions, consent or approval:** read [docs/permissions.md](docs/permissions.md) before changing the gate, rules, reviewers or their UI.
- **Plugins, Composio, or a plugin tool call:** read [docs/plugins.md](docs/plugins.md) before changing a session, a Connect Link, a plugin row or its copy.
- **UI:** read [docs/interface.md](docs/interface.md) before changing layout, interaction, theme, motion or brand. Its decisions override skill defaults; code owns exact tokens and timings.
- **Deferred work:** check [docs/cross-cuttings.md](docs/cross-cuttings.md) for the area you touch; remove completed entries. App/package READMEs hold local setup and test gotchas.
- **Renderer structure:** see the [frontend coherence audit](docs/design/frontend-coherence.md) for proposed ownership and component boundaries.
- **Skills beyond the required table:** before planning, domain/module design, review, debugging, testing strategy, model integration, research, PRs/specs/tickets, UI polish or agent/workflow changes, read [skill triggers and invocation rules](docs/agents/skills.md). User-invoked skills require the user to run `/name`; ask rather than auto-loading them.
- **Issue work:** read [issue-tracker operations](docs/agents/issue-tracker.md); for triage/spec/ticket labels, also read [triage labels](docs/agents/triage-labels.md). For vocabulary or decision documentation, read [domain docs](docs/agents/domain.md).

## Repository rules

- Use `bun` / `bunx` for installs and scripts. `bun run check` must pass before a commit. Use Conventional Commits.
- Run `bun run verify` before you push: fmt, lint, typecheck, tests and builds. It refuses when this checkout has no pre-push gate, so run `bun run hooks` once per clone; that installs the gate for every worktree of the checkout. Bun does not run the root `prepare` script, so nothing installs it for you.
- Keep pure domain logic in `packages/core/src/<domain>` and server effects in `packages/server/src/<domain>`. Engines and runner own execution adapters. Expose only needed files through explicit subpath exports. Keep `apps/api/server/` to the Worker entry, thin API routes and Durable Object orchestration.
- Separate pure logic from effects: a pure file imports nothing that performs I/O. Name files and folders after their domain.
- Update a package's `README.md` in the same change that adds, removes or renames a subpath export.
- Never edit `CLAUDE.md` or `GEMINI.md`; both are generated. Edit `AGENTS.md` for agent instructions.

## Required skills

Before writing or editing documentation, including `AGENTS.md` and skills, load `writing-for-agents`.

| Before                                                                              | Load                                                                           |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Writing or editing code                                                             | `code-conventions`                                                             |
| Placing frontend code, changing slice imports or public APIs                        | `feature-sliced-design`                                                        |
| Designing React component APIs, context providers or growing boolean props          | `vercel-composition-patterns`                                                  |
| Writing or reviewing React rendering, effects, memoization, fetching or bundle size | `vercel-react-best-practices` (React rules only; skip Next.js-specific rules)  |
| Changing D1 tables, columns, indexes or migrations                                  | `d1-drizzle-schema` (schema docs belong in `packages/server/docs/database.md`) |
