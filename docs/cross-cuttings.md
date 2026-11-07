# Cross-cuttings

Small follow-ups deferred while building, each judged easy to add later. When one is done, delete its entry in the same change. Bigger deferred work lives in `docs/architecture.md` (§14 Extension points).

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

## Attachments

7. **Room attachments.** Rooms take text only. Adding files means `RoomSendInput.attachments`, a column on the RoomAgent's `messages`, and passing refs through `unseenBy` → `BotAgent.roomMessage` → `backgroundTurn`'s `user_msg`. Where: `@kriyabot/protocol/rooms`, RoomAgent, BotAgent.
8. **Orphaned uploads.** Files uploaded but never sent, and files of deleted chats or bots, stay in R2. Add a lifecycle rule or a sweep of `u/<userId>/attachments/` against the BotAgents' refs. Where: R2 bucket config, UserHub.
9. **Video audio track.** Video reaches API engines only as a note. Extracting the audio for Whisper needs a decoder the Worker does not have; revisit with Cloudflare Media Transformations or the sandbox's ffmpeg. Where: `@kriyabot/attachments/load`.
10. **Earlier files after a sandbox restart.** CLI turns write only the current message's files; files from earlier messages are gone if the container restarted. Rewrite the thread's recent attachments when a session is not resumed. Where: BotAgent `runCliTurn`, Sandbox.

## Local-dev caveats (not code)

- Colima now runs x86 images through Rosetta (`colima start --vz-rosetta`, Rosetta 2 installed 2026-11-06). Before that, QEMU lacked AVX and Codex's code-mode host was killed (`SIGKILL`).
