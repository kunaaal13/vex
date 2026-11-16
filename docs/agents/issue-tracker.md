# Issue tracker

Vex tracks issues and pull requests on GitHub in `kunaaal13/vex`, the repository's canonical name; the `origin` URL still uses the old `kriyabot` name and redirects. Use the `gh` CLI for reads and writes.

- `to-spec` publishes a spec as an issue and applies the `ready-for-agent` label.
- `to-tickets` publishes one issue per tracer-bullet ticket, in dependency order, with native blocking links where the tracker supports them.
- `triage` works from GitHub Issues. External pull requests are **not** a request surface: do not pull open PRs into the triage queue.
- `code-review` finds the originating spec through issue references in commit messages. When work has no issue, pass the spec path explicitly, for example `design.md`.

Local scratch material (briefs, plans, review records) stays under `.review/` or `.perch/`, both gitignored. Do not commit it.

Useful commands:

```sh
gh issue list --repo kunaaal13/vex
gh issue create --repo kunaaal13/vex
```
