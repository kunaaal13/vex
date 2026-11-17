# Permissions

How Vex decides whether an assistant may act, and the invariants every change must keep. This
describes the current implementation, not a proposal. Code owns exact strings; read the files
named here.

## The one gate

Every non-intrinsic tool call and every CLI permission ask passes `runTool` /
`cliPermission` in `apps/api/server/durable-objects/bot-agent/tools/dispatch.ts`. The gate is
`bot-agent/permissions.ts`; the evaluation lives in `packages/core/src/rules/evaluate.ts` and
persistence in `packages/server/src/chat/permission-store.ts`.

Intrinsic flows bypass the gate on purpose: `ask_user`, `request_secret` and browser handoff. A
Desk tap still runs the deterministic checks (invariants, Never rules, audit) and skips only the
ask; it must also be benign, flag-free and safe-risk (`deskPreApprovalEligible`). Anything else
must be judged.

## Decision order

Order is the safety property. Do not reorder without changing these notes.

1. **Classify** the call (`packages/core/src/rules/classify.ts`): category, risk, flags, summary.
2. **Hash** the proposal: SHA-256 over tool name + canonical JSON (`packages/core/src/rules/context.ts`).
3. **Hard invariants** block immediately: remote code execution, unsafe URL scheme, private or
   metadata URLs, credential paths. Nothing below can unblock these.
4. **Internal housekeeping** tools run without review.
5. **Standing Never rules** that match deterministically hard-block, with no model call.
6. **A matching approved consent** allows exactly this proposal, once, and is consumed.
7. **Standing Always rules** that match allow only when the call is clean: safe risk, a tool
   pattern, no risk flags, and no untrusted observation in this turn.
8. **Reviewers**, only for what is left: `auto-200m-2` (local, may veto) in parallel with Cloud
   Guardian (Jev, then Workers AI). Errors, timeouts and disagreement never approve.
9. **A basis** (`allowBasis`): an allow has to name why, in terms the server holds. A model
   verdict is not one.
10. **Verdict**: `allow`, `ask` (proposal-bound consent in chat), `deny_with_alternative`
    (capped by `MAX_DENIALS_PER_TURN`), or `hard_block`.

Background turns never ask: an ask becomes `deny_with_alternative` or `hard_block`.

## Why an allow was allowed

A reviewer may veto or ask. It may not grant: "the model thought it was fine" is not a record
anyone can inspect, so an allow must cite one of these, and none of them come from a model:

- `standing-rule`: an enabled rule of the owner's about this kind of action, by `ruleId` and its
  prose. The reviewer reads the prose; the server requires a rule whose category matches the call
  (or one written for any category), and one that names a tool or a target has to name this one.
  A rule about something else never authorizes.
- `action-class`: a per-class allow the owner set with the older rule mode (read from the `rules`
  table until those rows are migrated).
- `consent`: the proposal-bound approval, by `consentId`.
- `owner-instruction`: the message that opened this turn, hashed and quoted. Last turn's words are
  not this turn's grant, so a background or synthetic wake has no instruction basis at all.
- `classifier`: the classifier's own assessment of a safe, flag-free call, which the server
  computed and can re-derive.

A rule that names a tool or a target and matches the call allows on its own, with no model call,
below critical risk. A reviewer that is configured but answers nothing (a timeout, a malformed
answer, an error) is a failed review and asks; a reviewer with no credentials at all is absent,
and an action it would have covered asks too.

The basis is stored on the audit row (`permission_audits.basis`) and shown with it, so the history
reads "Allowed by your rule \"...\"" rather than a verdict with no author. A reviewed allow with
no citable basis becomes an `ask` in chat and a `hard_block` in a background run.

## Standing rules

Plain English for people, structured for the runtime. When a rule is saved, `compileStandingRule`
derives a category and, when the wording names one, a target (email, domain, URL, path). The row
stores `tool_pattern` and `target_glob` beside the prose. Matching uses `standingRuleCovers`;
`general` with no pattern is prose-only and reaches the model instead.

A rule that cannot be structured is still enforced by the reviewers. It is weaker: it costs a
model call per action and depends on the reviewer being up.

## When a reply counts as approval

A reply is read by a classifier, and a classifier may not grant. A reply commits at most one
thing, and only when exactly one is waiting (`conversationalCommit`):

- one open consent for this chat, unexpired, matching the proposal it was raised for: approved,
  and the gate still re-checks the hash when the call is retried;
- one proposed standing allow from a previous turn: accepted, and only then saved.

Two of anything, a consent from another chat, or an expired row means the assistant asks again in
one line naming what it thinks is being approved. Either way the audit row quotes the message that
was read, so the history shows what the owner actually said.

A standing allow a reply proposes is **not** a saved rule. It is a `pending_rule_proposals` row
with a 30 minute deadline, shown to the owner in their own words, and only their acceptance creates
the rule. Revocations and Never rules still apply straight away: they only take permission away.

## Consent

A pending consent is a row in `pending_consents` bound to `toolName` + `argsHash`. A "yes"
approves at most one named consent; when several are open the assistant must ask which. Consent
does not survive a changed argument, a different tool, expiry (30 minutes), or a matching Never
rule, because the rule is checked first.

## Guard inference

`@vex/runner/guard` is the one contract. `createGuard` adds a per-call deadline and clamps
scores; a `GuardError` is no signal. `@vex/runner/guard-http` is the only runtime: it talks to
any host serving `POST { inputs }`, parses the answer with `parseAuto200m2Response`, and is used by
the desktop runner host when `VEX_AUTO_GUARD_URL` is set. No host can score in-process yet, so
callers must never assume a guard is present.

Bands (`AUTO_200M2_APPROVE_MAX_DENY` 0.2, `AUTO_200M2_DENY_MIN` 0.65) are uncalibrated product
values, not the model card's 0.36/0.5. Treat them as placeholders until staging data exists.

## Persistence

| Owner    | Table                    | Holds                                                    |
| -------- | ------------------------ | -------------------------------------------------------- |
| UserHub  | `standing_permissions`   | team or bot rules, prose + structured matcher            |
| BotAgent | `pending_consents`       | proposal-bound confirmations                             |
| BotAgent | `permission_audits`      | one row per verdict for the user-facing history          |
| BotAgent | `pending_rule_proposals` | a standing allow a reply proposed, waiting for the owner |

Audits and settled consents are append-only today. There is no retention job.

## Invariants to keep

- Deterministic checks run before any model; a model can only narrow, never widen them.
- One "yes" approves one proposal.
- A write must not evaluate before an earlier untrusted read's output is visible
  (`beginUntrustedRead` holds a slot inside the evaluation lock).
- A Desk draft skips review only for benign, flag-free, non-critical calls.
- A CLI ask that looks like a gateway call must be non-mutating and name a tool this turn offers.
- Synthetic wakes (`continue:`, `routine:`, `room:`, `mcp:` and friends) never count as a human
  granting consent.
- Every verdict is audited with a plain-English reason.

## Known gaps

- No channel or mobile surface; consent exists only in the desktop chat.
- No pending-ask notification or reminder.
- Cloud Codex runs `danger-full-access` with its own approval policy, so its commands can bypass
  this gate (`packages/core/src/engines/acp-profiles.ts`).
- Consent arguments are stored as written and shown in the audit row; the reviewer path redacts
  tool output, the stored args do not yet.
- Thresholds and latency are unmeasured against real traffic.

The two independent reviews of the first cut named these open, and they are the next work:

- A grant is bound to the tool's own arguments plus the CLI kind, scope and files, and an agent
  reports at most eight files (`engines/acp-events.ts`), so two patches to the same reported files
  can share one hash. An ACP path carried outside `rawInput` (`engines/cli-scope.ts`) and a browser
  reference that resolves against the live tab are not in that envelope, and nothing re-verifies it
  at the boundary. Until then an approval names the action it was granted for, not the bytes.
- `acp-client.ts` approves display-hidden call IDs before the gate runs, so an ask the adapter
  chooses not to show never reaches it.
- Trusted intent is still inferred from text (`extractTrustedUserText`), not from an origin the
  server recorded at ingress, so MCP text stored as a user message can be read as the owner's
  words.
- A connector's own read hint drives the read-only boundary (`connectors/mcp/catalog.ts`) even
  when the classifier sees a mutation.
- `web-fetch.ts` and the browser follow redirects without rechecking the destination, so URL
  policy is checked on the proposal and not at the sink.
- The denial cap runs after paid inference, and no provider call carries a shared deadline.
- Rows in the old `rules` table still block and still count as a per-class allow, but nothing in
  Settings can show or remove them: the page manages standing permissions in the UserHub. Until
  they are migrated, that table is a permission the owner cannot inspect.
- A thread still carries `approval_mode`, and `setChatApprovalMode` still writes it, but nothing
  decides from it any more. The composer's picker is gone; the column and the RPC are main's and
  are left for a change that owns the threads schema.
- A reply that commits a rule still trusts the classifier's reading of its target and scope: the
  owner accepts a rule the assistant restated in their own words, not one they typed. Showing the
  parsed category and target beside the question is the next step, and it belongs in the chat UI.
