# Issue tracker

Vex tracks issues and pull requests on GitHub in `kunaaal13/vex`, the repository's canonical name; the `origin` URL still uses the old `kriyabot` name and redirects. Use the `gh` CLI for reads and writes.

- `to-spec` publishes a spec as an issue and applies the `ready-for-agent` label.
- `to-tickets` publishes one issue per tracer-bullet ticket, in dependency order, with native blocking links where the tracker supports them.
- `triage` works from GitHub Issues. External pull requests are **not** a request surface: do not pull open PRs into the triage queue.
- `code-review` finds the originating spec through issue references in commit messages. When work has no issue, pass the actual spec path explicitly; [domain docs](domain.md) identifies the existing product and decision references.

Local scratch material (briefs, plans, review records) stays under `.review/` or `.perch/`, both gitignored. Do not commit it.

Useful commands:

```sh
gh issue list --repo kunaaal13/vex
gh issue create --repo kunaaal13/vex
```

## Wayfinding operations

Used by `/wayfinder`. The map is one issue labelled `wayfinder:map`; its tickets are child issues.

- **Map**: `gh issue create --label wayfinder:map`, with the Notes / Decisions-so-far / Not-yet-specified body from the skill.
- **Child ticket**: create with `gh issue create --parent <map> ...`, or attach afterwards with `gh issue edit <parent> --add-sub-issue <child>`. Label it `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, or `wayfinder:task`. Without sub-issues, add `Part of #<map>` to the child body and list the children in the map.
- **Blocking**: use GitHub's native dependencies. `gh issue edit <child> --add-blocked-by <blocker>` (or `gh issue create --blocked-by <n>,<n> ...`). A ticket is unblocked when all blockers are closed. Where dependencies are unavailable, put `Blocked by: #<n>, #<n>` at the top of the child body.
- **Count open blockers**: `gh api repos/kunaaal13/vex/issues/<n> --jq .issue_dependencies_summary.blocked_by` (0 means startable). `gh issue view <n> --json blockedBy` includes closed blockers; filter with `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`. Always read the `Blocked by: #<n>, #<n>` line in the issue body when that fallback is in use, regardless of the native count, and check each referenced issue before treating the ticket as unblocked. A null or empty summary does **not** by itself mean startable.
- **Frontier query**: list the map's open children, drop any with an open blocker or an assignee, and take the first in map order.
- **Claim**: `gh issue edit <n> --add-assignee @me` as the session's first write, then post `CLAIM <session-id>` as a comment. Claims are cooperative, not exclusive: two sessions using the same GitHub account can both write the same assignee, so the second write is indistinguishable. Before acting on any claim, re-read the issue with `gh issue view <n> --json assignees,comments` and confirm the latest `CLAIM` comment is yours. If it is not, abandon the ticket. Strict exclusivity needs distinct bot accounts per session or an external lock.
- **Recover an interrupted claim**: an assignee with no `CLAIM` comment is stale, not owned. Never release a claim just because its `CLAIM` comment is older than the current session: a live claim from an earlier session is necessarily older. Recover only after confirming the owner has stopped, by an explicit `RELEASE <old-session-id>` comment or direct user confirmation. Then remove the assignee with `gh issue edit <n> --remove-assignee @me` and claim it normally. A frontier query must not treat an assignee-only ticket as permanently busy; inspect its comments before skipping it.
- **Resolve**: `gh issue comment <n> --body "<answer>"`, then `gh issue close <n>`, then append a gist and link to the map's Decisions-so-far.

The `wayfinder:map` and `wayfinder:<type>` labels were not created on the remote when these skills were vendored. Create them before the first `/wayfinder` run.
