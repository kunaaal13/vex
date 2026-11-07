# Cross-cuttings

Small follow-ups deferred while building, each judged easy to add later. When one is done, delete its entry in the same change. Bigger deferred work lives in `docs/architecture.md` (§14 Extension points).

## Port pipeline (from synara and monocode, 2026-11-07)

Being built in this order; delete each line when it ships.

- **Usage limits:** a CLI plan limit becomes a card with the reset time; the bot continues by itself after reset.
- **Richer CLI events:** map ACP `plan` and usage/context updates to events the chat shows.
- **Routines:** "stop when" condition, off after 3 failures in a row, structured run result (notify/quiet), misfire policy, bot-proposed routines accepted by card.
- **Delegation watch:** nudge, then retry once, then "waiting on you" for quiet `message_bot` and room work; one key per task so a retry never repeats a change.
- **Needs-you inbox:** open cards first, then working, unread finished, failed; a sidebar badge.
- **Chat scroll:** follow new content only near the bottom; a jump-to-latest arrow otherwise (chat and rooms).
- **Approval keys:** 1–4 answer the card (ignored while typing); a fourth choice, "Deny and stop".
- **Status dots:** Waiting on you / Working / Done on every bot and room in the sidebar.
- **Delayed loading:** loading text appears only after 150 ms.
- **Turn timer:** "Worked for 1m 4s" on each turn.
- **Drafts per chat:** keep each chat's unsent text when switching away (chat and rooms).
- **Routine outcomes:** each run ends "Messaged you" / "Nothing to report" / "Couldn't finish", with a recent-runs list (part of Routines).
- **Context ring:** how full the CLI's context is, amber at 75%, red at 90% (part of Richer CLI events).
- **Memory gauge:** MEMORY.md lines and characters against its budget in bot settings.
- **Quote to reply:** select text in a reply, "Add to chat" quotes it into the composer.
- **Usage-limit strip:** "Codex usage limit reached · resets in 2h" above the composer, with "Resume at reset" (part of Usage limits).
- **Status ticker:** one line showing the bot's newest action instead of "working…".
- **Unread counts:** replies finished while a chat was out of view, per chat and bot.

## Tools and approvals

1. **Codex's own tools bypass our cards.** `codex-acp` starts sessions in its "agent" mode (Auto review): Codex's Guardian approves its own shell commands and edits, even `rm -rf` the user asked for, so only Kriyabot's tools (via `/gw/mcp`) reach our approval cards. Tried and not effective in that mode: `[features] guardian_approval = false`, `approvals_reviewer = "user"`, `~/.codex/rules/*.rules` with `decision = "prompt"`. The modes that do ask the user (`read-only`, `workspace-write`) run commands through Codex's bwrap sandbox, which needs user namespaces that local Docker blocks; Cloudflare's VM-based containers may allow it. Next: on a deploy, try `session/set_mode` to `workspace-write`. (Claude Code does not have this problem: its Manual mode routes edits to our cards.) Where: `@kriyabot/engines/acp-profiles`, `acp-client`.

## Accounts

2. **Quotas.** Nothing limits what one user can spend: turns, tokens, sandbox minutes, routine runs. Count usage per user (turns already log `usage` events) and stop with a clear "limit reached" message past a per-user cap. Needed before inviting people beyond family and friends. Where: UserHub, BotAgent `runTurn`.
3. **Admin page.** Invites exist only as the sidebar's one-time link. Add an owner-only page: users, invites (create, revoke, used by whom), per-user usage, disable a user. Where: `apps/web` route + `@kriyabot/auth/invites`, D1.

## Triggers

4. **Email.** Parked (user's call, 2026-11-07). Plan when picked up: a D1 `email_routes` table (address → user, bot), the Worker's `email()` handler parsing with `postal-mime`, an allowlist of senders per bot (the user's own address by default), a background turn in the bot's "Email" chat; replies need a `send_email` binding. Testable locally through `/cdn-cgi/handler/email`; the real address needs Email Routing on a domain. Where: `entry.ts`, `@kriyabot/triggers`, D1.

## Engines and sandbox

5. **Smaller instance.** The sandbox runs on `standard-1` (4 GiB, ½ vCPU). Measured locally 2026-11-06 (x86 under Rosetta): one turn peaks at ~360 MiB for Codex, ~340 MiB for Claude Code, so `basic` (1 GiB, ¼ vCPU) fits one or two turns at once. Still unknown: whether ¼ vCPU makes CLI start-up and turns too slow. Measure turn time on `basic` after a deploy. Where: `Sandbox.container()`.
6. **Egress allowlist.** The sandbox can reach the whole internet; a prompt injection could exfiltrate the CLI's login. Tried 2026-11-06: start with `enableInternet: false`, route allowed vendor hosts with `container.interceptOutboundHttps("host:443", ctx.exports.SandboxEgress)` to a `WorkerEntrypoint` that `fetch`es them, and trust `/etc/cloudflare/certs/cloudflare-containers-ca.crt` (`SSL_CERT_FILE` for Codex's Rust client, `NODE_EXTRA_CA_CERTS` for the Node adapters). Anthropic works this way (every `api.anthropic.com` call 200); chatgpt.com answers every Worker-forwarded request with 403 (OpenAI's bot protection), so Codex breaks. Since both engines share one container, it was reverted. Options: a separate locked-down container per engine (Claude only), or wait for direct-egress allowlists in Cloudflare Containers. Where: Sandbox DO, `entry.ts`.

## Local-dev caveats (not code)

- Colima now runs x86 images through Rosetta (`colima start --vz-rosetta`, Rosetta 2 installed 2026-11-06). Before that, QEMU lacked AVX and Codex's code-mode host was killed (`SIGKILL`).
