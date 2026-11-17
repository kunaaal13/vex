# Constraints

Read the section matching the boundary you are changing. These are project-specific rules and caveats, not an implementation inventory or a claim that every safeguard is complete. [Architecture](architecture.md) locates the code; [cross-cuttings](cross-cuttings.md) tracks known gaps.

## Events and execution

- Keep bot history append-only. Persist each event and its message/card projections atomically. Admit a user turn, its first message, any first title and removal of its queued item in one SQLite transaction. Dispatch the admitted turn even if live publication fails; D1 usage accounting remains separate. Preserve message identity across streamed deltas and engine switches.
- Event sequences are bot-wide, even when reading one thread. Resume from the newest raw event covered by replay, not the last compacted record. Initial/history windows include whole turns and outstanding approvals; transport compaction must leave durable history intact.
- Reuse client IDs for delivery retries; branches need fresh IDs and must not inherit live approval state. A new continuation or retry turn does not guarantee exactly-once external effects. Reconcile ambiguous executor delivery rather than blindly resending.
- Keep one open turn per thread. Foreground work queues; background work has separate admission. Register cancellable state before executor dispatch and recheck cancellation/disablement across asynchronous execution boundaries. Stop pauses the queue and expires cards; restart interrupts abandoned turns and expires waiters it cannot restore. Remote cancellation is best-effort, not rollback.
- Commit staged memory only after clean, non-aborted completion. Fallback changes the current attempt, not the saved bot configuration; log the switch. CLI session cursors belong to their engine, with legacy unnamed cursors handled at the boundary.
- Bound work at the relevant layer: prompt/tool budgets, browser transport, retries and storage are different limits. Monthly turn caps do not cap tokens or storage; paged output does not prove a bounded underlying read. Cleanup must retain data when an owner fails to answer a reachability check.

## Permissions and identity

- Prove user ownership and roster existence before waking a bot/room DO. Apply the same ownership rule to reads and sockets; connection-time authentication alone is insufficient. Scope non-session credentials to their purpose: runner pairing, active-turn tools, webhook delivery or OAuth callback.
- Disablement must also reject existing grants and credential-only entry points, close sockets and cancel registered turns. It cannot undo effects already performed.
- Sign-up is invite-only. Claim invites atomically and enforce email locks; initial ownership requires address proof or the configured bootstrap secret. Dev bootstrap stays build-gated and local-only.
- Desktop OAuth finishes in the system browser. Deep links carry an opaque ticket, never a session token; nonce and verifier bind it to the requesting app. Ticket reads may retry, but one-time redemption may succeed only once. Unsupported clients must update rather than take an insecure fallback.
- Derive a turn's tool set from its grants. Saved rules precede defaults; approval modes relax an ask, never a block or read-only restriction. An otherwise-asking background write is blocked, but an explicitly allowed write can run. Questions, secret entry and browser handoffs still require the user's action.
- Keep API tools, gateway tools and CLI permission asks on the same policy path. Deduplicate gateway resends within the running turn, including their approval waiters. Read-only consultation needs a reduced tool surface, not merely a prompt instruction. Effect hints are classification, not proof of safety.

## Secrets and untrusted content

- Vendor CLIs own subscription sign-in and refresh. Accounts remain single-user; local logins stay local, hosted logins are sealed and resealed after refresh. Usage inspection must not independently refresh tokens. Strip stray vendor API keys/base URLs and runtime injection flags from adapter environments so a subscription cannot silently become paid API execution. Verify vendor approval before offering hosted subscription use.
- Seal credentials with per-user keys and associated data binding their slot. Master-key rotation must cover lazily opened bot secrets as well as UserHub credentials before retiring the previous key. MCP connector tokens stay in the hub; executors receive a short-lived turn token, not Vex's long-lived secrets.
- Redact known secrets before durable logging, browser broadcast and model-facing tool results, including encoded forms and streamed fragments. Preserve protocol structure; refuse structured actions whose redaction would change their meaning. User messages/answers remain as written, and unknown secrets are not covered. Truncation is not redaction.
- Secret entry uses dedicated RPC and sealed storage, not chat events. `secret_fetch` injects only at the exact consented HTTPS origin/placement, overrides conflicting caller values and follows no redirects. Rebinding requires fresh consent.
- Construct blob paths from verified identity and validate uploads against bytes, not just declared MIME. HTML views may be stored as event data, but execute only in an opaque, sandboxed frame with its restrictive CSP; executable attachments must not run in the app origin. Preserve WebRTC/nested-frame hardening as well as CSP.
- Treat browser Live View links as credentials. Mask form values and sensitive URL components in snapshots/teaching; ordinary page text and screenshots can still disclose data. Removing a saved sign-in does not clear an already-open tab.
- Browser DNS checks are a filter, not complete SSRF isolation: addresses are not pinned and some channels escape interception. Open sandbox egress and hosted Codex's native approval bypass remain known limitations in [cross-cuttings](cross-cuttings.md#engines-and-sandbox-check-on-the-next-deploy). Chats are not end-to-end encrypted, and credential sealing does not encrypt R2 objects at the application layer.

## Desktop and local execution

- Keep session credentials and OS capabilities in Electron's main process. The renderer stays sandboxed and context-isolated without Node/webviews; validate IPC sender and arguments. Strip authentication headers/cookies from renderer-visible responses and sign sockets outside the page. App-origin possession is not authentication.
- Use the same app origin in development and packaged builds. External HTTP(S)/mail links belong in the system browser; grant supported permissions only to trusted app pages. Desktop pairing is origin-bound and encrypted; refuse it without a usable keyring rather than falling back to plaintext.
- Negotiate runner capabilities and reconcile delivery before sending turns. Socket loss need not kill the process, but sequence gaps, missing retained state and recovery deadlines must fail visibly rather than silently run elsewhere.
- Bind a chat's project/place before work and recheck team and runner on execution. Validate proposed browsing/creation paths separately from registered execution paths, including real-path containment and symlink escapes. These checks constrain Vex's placement, not arbitrary vendor CLI behavior.
- Keep checkpoints outside the user's repository, separate per worktree, with an undo capture before restore. Mutating Git operations, restore and removal refuse busy folders. Write Vex skills to bot workspaces, not project checkouts. Cloud workspace snapshot recovery is not implemented; do not promise cloud project persistence.
- Load the login-shell environment for local tools, then sanitize the child environment. Close adapter input and pending asks before escalating process termination: a vendor child may be writing rotated credentials. Setup cancellation must also terminate the process group.
- Closing the macOS window may leave local work running; ordinary quit and update restart warn on active turns. Cancelling restart keeps the runner alive; confirmed quit stops it before installation. Keep renderer resources and patch caches under account/bot keys so account changes and bot deletion remove private data.

## Compatibility

- Normalize supported legacy values at schemas, so domain code sees one type. Keep emitting values older supported peers accept; gate new behavior by capability or protocol floor. Test both old/new inputs and partial migrations. Record support changes beside the owning protocol, not in a second wire inventory.
- Visible names are Vex; persisted Kriya/Kriyabot identities are not unfinished copy cleanup. Electron's internal `Kriyabot` name selects the `safeStorage` keychain entry: renaming it can make credentials unreadable. A new bundle id can also break the existing app's update path.
- Preserve supported origins, deep links, bridge/IPC names, setup-bot/avatar forms, theme ids and runner configuration fallbacks. Honor stored absolute worktree paths, branch prefixes and checkpoint refs instead of deriving renamed replacements.
- Origin migration copies app-owned keys only, keeps destination values and marks completion after success. Retry failure without blocking startup; completed migration must not resurrect deleted drafts.
