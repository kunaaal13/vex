# Permissions

How Vex decides whether an assistant may act, and the invariants every change must keep. This
describes the current implementation, not a proposal. Code owns exact strings; read the files
named here.

## The one gate

Every non-intrinsic tool call and every CLI permission ask passes `runTool` /
`cliPermission` in `apps/api/server/durable-objects/bot-agent/tools/dispatch.ts`. The gate is
`bot-agent/permissions.ts`; the evaluation lives in `packages/core/src/rules/evaluate.ts`.
Standing rules persist in the UserHub through `packages/server/src/chat/standing-permission-store.ts`;
consents, rule proposals and audits persist in each BotAgent through
`packages/server/src/chat/consent-store.ts`. Who wrote each user-slot message is recorded on its
`user_msg` event (`origin`), and `packages/core/src/chat/provenance.ts` decides from it which
messages are the person's trusted intent.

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
4. **Standing Never rules** that match deterministically hard-block, with no model call. They run
   before housekeeping, so `never write to memory` stops `memory_write`. An internal helper is
   matched strictly: only a rule naming that tool, or a target the call really reaches, stops it.
5. **Internal housekeeping** tools run without review, except a writing helper in a background
   run that has read untrusted content, which goes on to the steps below.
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

With no Cloud Guardian judgment, a call is allowed without review only when the turn has read no
untrusted content: after a web page or an email, even a clean read asks (or stops a background
run), because nothing has checked whether that content is steering it.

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

Plain English for people, structured for the runtime. `bindStandingRule`
(`packages/core/src/rules/bind.ts`) runs at save time, and a rule that binds to nothing is refused
with a sentence in the person's own words rather than stored:

- the words name one tool, meaning every word of that tool's name appears in the rule ("always
  allow saving skills" is `skill_save`, and "never delete files" is not `file_create`), so the row
  gets a `tool_pattern`;
- else the words name a target (email, domain, URL, path), so the row gets a `target_globs` list;
- else a Never rule binds to the category its words are about. An Always rule never gets this
  shortcut: an allow that cannot be bound is the wildcard this rule exists to prevent.

A rule may name one target or several, and every one of them is compiled: `never send anything to
alice@a.com, bob@b.com, or carol@c.com` guards all three addresses. Words that name a target of one
kind and a target of another — an address beside a path — are refused with a sentence, because one
rule covers one kind of target and a row holding half of what was typed would read as a wall and
not be one. A bare file name beside a folder is one kind: both are paths, and a Never keeps both,
since blocking the file anywhere only takes permission away. An Always keeps the folder alone, and
refuses the rule when the words join a file to the folder as a second location — `~/myrepo and
package.json` — rather than silently dropping the file, because it must never gain a location the
words did not name. A file the words put inside the folder, `package.json in ~/myrepo` or
`~/myrepo and its package.json`, needs no entry of its own: the folder already holds it.

A `target_glob` matches one kind of thing. An address is anchored whole, so a rule for
`alice@example.com` never covers `mallory@example.com`. A rule naming a domain covers the
addresses on it and, for a Never, the addresses under its subdomains too — `Never email
example.com` blocks `alice@mail.example.com` — while an allow keeps to the domain itself. A path
is a location, kept with the root it was written from. An Always rule for `~/skills/drafts`
covers `~/skills/drafts/a.md` and `$home/skills/drafts/a.md`. Absolute and project-relative paths
ask because the gate does not know the runner's home directory. Both sides resolve `.`, `..`,
and repeated separators before matching from the start. An absolute rule such as `/etc/nginx`
covers only that path. A path the words give without a leading separator is
a project path, not a filesystem one: `Always allow editing src/components/Button.tsx` keeps
`src/components/Button.tsx`, and covers a call that reports that path from the folder it runs in,
because which folder that is is not known when the rule is matched. It never covers a rooted path:
`/tmp/evil/src/components/Button.tsx` and `/Users/me/vex/src/components/Button.tsx` both ask, since
a rooted value names a folder the words never named. A Never rule is deliberately looser, lining
its segments up anywhere in the path — resolved with `.` and `..` like the allow direction — so
`~/skills` also blocks `/srv/skills/x`, and a Never about a project path also blocks its trailing
spelling at any root, because that spelling is all the wall has left once the folder it runs in is
unknown: `Never edit src/components/Button.tsx` blocks `/components/Button.tsx`. A wall that is
slightly too wide only takes permission away. A rule naming a bare file, `package.json`, covers
that file at any root. A URL is a location
too, keeping its own origin and the case of its path, so `https://example.com/drops` covers
`https://example.com/drops/a.png`, never a nearby host, and never
`https://example.com/drops/../admin`. The URL parser resolves dot segments separately from the
query and fragment. Quote paths that contain spaces. An Always rule keeps the case of its path.

A target longer than 200 characters is refused at save with a sentence: a stored rule cannot carry
one, and a row that did would make the whole list of rules unreadable.

A rule naming a bare domain covers a URL on that host: `Never visit example.com` blocks
`https://example.com/login` and, as a Never, `https://www.example.com/`; an allow keeps to the
host itself. A URL path is decoded whole, escaped slashes included, and `.` and `..` applied before
matching, because a server may decode `%2f` before it resolves: an Always for
`https://example.com/drops` does not cover `https://example.com/drops/..%2fadmin`. A path starting
`~\` reads its backslashes as separators.

A Never that names a target follows the target into any category of call. The category a call is
read as is a guess; the target is not: `Never edit ~/taxes` also blocks a CLI edit of
`/home/u/taxes/2025.md`, a shell `echo hi > ~/taxes/x`, an MCP `write_file` into `~/taxes`, and a
read there; `Never email bob@corp.com` blocks `send_invoice_email` to bob. Across categories only a
real match counts: an address in a recipient field, or a location in a destination field or a
path- or URL-shaped value. A CLI ask's scope is read as a destination too. Binding follows the
same reading: a Never that names a target is saved without a tool pattern even when its words name
a tool, so `Never create files in ~/taxes` is not narrowed to `file_create`.

Several targets are read with the effect in mind. A Never rule hard-blocks as soon as the call
reaches any target it names: it reads the call's destination fields at any depth and without case
(`{options: {Bcc}}` counts), a list joined by commas, spaces or newlines, every path- or
URL-shaped value, and a raw message's own headers or a channel id. A Never about addresses that
meets a destination it cannot read at all — a channel id, a call that names no destination — stands
rather than becoming a prompt, because an unattended run must not send to an address its owner
forbade. An Always rule covers the call only when every destination it reaches is named, so a rule
for `alice@a.com or bob@b.com` never carries a message that also goes to `dave@d.com`, and a call
that names no destination is not carried by one. An allow reads structured recipient fields and
asks when the call uses a raw message or an unreadable destination. It fails closed on anything it
has no field name for: every other value that is itself an address list (`cc_emails`, `reply_to`)
has to be covered by an address rule, and every other path- or URL-shaped value (a copy's
`destination`) by a location rule, or the call asks.

The matcher is not an input. A caller that sends `toolPattern`, `targetGlob` or `targetGlobs` is
refused with a sentence, and a `null` from a client written before that refusal still saves: the
binding comes from the words at save time, and a reworded rule is bound again from its new words.
No caller can hand the gate a `toolPattern` of `*`. A rule scoped to one bot binds against that
bot's servers, and a team rule binds against every bot's, because a team rule applies to all of
them. A row stores `bound = 1` once its words were bound; rows written before this binding existed
carry `0`.

Matching uses `standingRuleCovers`. When a rule names a tool, the tool name takes the place of the
stored category. Any targets still have to match the call. A rule with no pattern or target
matches only when it is a Never bound to a category and
`bound = 1`: a legacy row with a category and no matcher matches nothing, and the reviewers read its
prose as they did before. A reviewer's reading of the prose is never a grant: `allowBasis` cites a
rule only when `standingRuleCovers` passes for this exact call, so a rule about saving skills
cannot authorize creating a bot.

A revocation names the tool, the target or the category the words name. Naming a target takes that
target out of every enabled allow rule that also guards others, and turns a rule off only when
nothing it guarded is left; naming a tool or a category turns off the rules it covers.

## When a reply counts as approval

Vex displays its own question for one pending request or proposed standing rule. The latest assistant
message must contain that question and match the sequence saved on the request. A bare "yes" approves
the request or saves the rule. A bare "no" closes it. A rule proposal expires after 30 minutes.
Revocations and Never rules apply immediately.

A bare answer that ties to nothing approves nothing. While a request is still waiting, the chat
says so — a "yes" to a reply that never asked, or to a request the chat has moved past, is answered
with what is still waiting — and with nothing open a bare yes or no is ordinary conversation the
gate leaves alone. It does not guess, and never resolves the model's reading of the reply.

## Consent

A pending consent is a row in `pending_consents` bound to `toolName` + `argsHash`. A "yes"
approves at most one named consent; when several are open the assistant must ask which. Consent
does not survive a changed argument, a different tool, expiry (30 minutes), or a matching Never
rule, because the rule is checked first.

The accepting turn replays the stored arguments through `runTool` before the model starts
(`runApprovedCalls` in `permission-conversation.ts`). The gate settles the pending row directly and
writes the audit. A setup failure leaves no approved grant for a later turn. The outcome comes back
as a gate note that `showPermissionMessages` posts to the chat, so the owner reads what happened even
when the model's turn fails.

Only Vex tools support this replay. A CLI operation that requires a fresh confirmation stops with
a reason because the chat cannot answer the runner's original request.

## What a person reads

The gate never shows machine output. Text an engine streams that is one JSON literal, whole or cut
off mid-call, is dropped before it reaches the chat (`chat/reply-text`); the words after it are
kept. A failed call's line carries the reason in plain words (`failureReason` in
`chat/tool-calls.ts`), and a request the person declined reads as one sentence, not a wall of JSON.

## Guard inference

The Worker reaches an HTTP guard (`AUTO_GUARD_URL`) through `@vex/engines/auto-guard-endpoint`,
injected as `autoReviewers.endpoint`; `packages/core/src/rules` does no I/O.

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
| UserHub  | `standing_permissions`   | team or bot rules, prose + tool pattern + target globs   |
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
- `acp-client.ts` approves display-hidden call IDs before the gate runs. A call is hidden only
  when its ACP kind is `other`, its title carries the gateway prefix and it names a tool in the
  turn's `gatewayTools` (`isOfferedGatewayCall` in `engines/acp-events.ts`). A turn from an older
  hub carries no `gatewayTools`, and then the prefix alone decides.
- A CLI that offers no one-time allow is answered with a one-time reject, never with
  `allow_always`, which would save a standing allow inside the CLI (`permissionResponse`).
- Messages logged before origins were recorded are still classified by their text shape
  (`extractTrustedUserText` in `packages/core/src/chat/provenance.ts`). MCP text posted into a Room
  appears there as a `User:` line, because the RoomAgent keeps no origin per message.
- A connector's read hint still sets a tool's `effect` (`connectors/mcp/catalog.ts`), and the CLI
  read-only guard and the list of tools a guest is offered read that field alone. The tool-side
  read-only guard in `runTool` and the unreadable-rule hold share one test,
  `isMutatingToolCall` (`packages/core/src/rules/classify.ts`), which asks the classifier as well,
  so a hinted read whose arguments mutate is held at both sites.
- `web-fetch.ts` and the browser follow redirects without rechecking the destination, so URL
  policy is checked on the proposal and not at the sink.
- The denial cap runs after paid inference, and no provider call carries a shared deadline.
- Rows in the old `rules` table still block and still count as a per-class allow, but nothing in
  Settings can show or remove them: the page manages standing permissions in the UserHub. Until
  they are migrated, that table is a permission the owner cannot inspect.
- A rule saved before this binding existed carries a category and no matcher, and `bound = 0`. It
  can no longer authorize or block anything by itself, which is what it did before this change as
  well; the Permissions page lists it, and the way to make it act is to save it again in words that
  name the tool or the target.
- A thread still carries an `approval_mode` column, but nothing reads, writes or decides from it.
  The picker and its RPC are gone. The chat summary still sends `ask` for older clients. The column
  stays until a change owns the threads schema.
- A reply that commits a rule still trusts the classifier's reading of its target and scope: the
  owner accepts a rule the assistant restated in their own words, not one they typed. Showing the
  parsed category and target beside the question is the next step, and it belongs in the chat UI.
