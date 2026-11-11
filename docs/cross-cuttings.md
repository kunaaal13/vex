# Cross-cuttings

Small follow-ups deferred while building, each judged easy to add later. When one is done, delete its entry in the same change. Bigger deferred work lives in `docs/architecture.md` (§14 Extension points).

## Tools and approvals

1. **Codex's own tools bypass our cards in the cloud sandbox.** On the local runner Codex now runs in its `read-only` mode (`runnerAcpMode`), so every edit, command and network use asks on our cards; verified 2026-11-07. In the sandbox `codex-acp` stays in "agent" mode (Auto review), where Codex's Guardian approves its own commands, because `read-only` and `workspace-write` need Codex's bwrap sandbox and local Docker blocks the user namespaces it needs. Next: on a deploy, check whether Cloudflare's VM-based containers allow bwrap, then set `acpMode: "read-only"` for Codex. Where: `@kriyabot/engines/catalog`, `acp-profiles`.

## Accounts

2. **Email.** Parked (user's call, 2026-11-07). Plan when picked up: a D1 `email_routes` table (address → user, bot), the Worker's `email()` handler parsing with `postal-mime`, an allowlist of senders per bot (the user's own address by default), a background turn in the bot's "Email" chat; replies need a `send_email` binding. Testable locally through `/cdn-cgi/handler/email`; the real address needs Email Routing on a domain. Where: `entry.ts`, `@kriyabot/triggers`, D1.

## Storage and access

3. **Room sockets skip the existence check.** `/agents/bot-agent/<userId>:<botId>` and `accountBot` ask `UserHub.hasBot` first, so a deleted or made-up bot id never wakes an empty BotAgent. `/agents/room-agent/<userId>:<roomId>` still checks only the name prefix; an unknown room id wakes an empty RoomAgent. Add a `hasRoom` RPC beside `hasBot` and the same check in `knownAgent`. Where: `entry.ts`, UserHub.
4. **`commitment_commands` is never pruned.** One small row per bot commitment tool call, kept so replays stay recognised after history trimming. Fine at personal scale; if it grows, drop rows older than any plausible CLI resend (say 30 days) in the hub's daily sweep. Where: `@kriyabot/commitments/store`, UserHub daily prune.

## Engines and sandbox

5. **Smaller instance.** The sandbox runs on `standard-1` (4 GiB, ½ vCPU). Measured locally 2026-11-06 (x86 under Rosetta): one turn peaks at ~360 MiB for Codex, ~340 MiB for Claude Code, so `basic` (1 GiB, ¼ vCPU) fits one or two turns at once. Still unknown: whether ¼ vCPU makes CLI start-up and turns too slow. Measure turn time on `basic` after a deploy. Where: `Sandbox.container()`.
6. **Egress allowlist.** The sandbox can reach the whole internet; a prompt injection could exfiltrate the CLI's login. Tried 2026-11-06: start with `enableInternet: false`, route allowed vendor hosts with `container.interceptOutboundHttps("host:443", ctx.exports.SandboxEgress)` to a `WorkerEntrypoint` that `fetch`es them, and trust `/etc/cloudflare/certs/cloudflare-containers-ca.crt` (`SSL_CERT_FILE` for Codex's Rust client, `NODE_EXTRA_CA_CERTS` for the Node adapters). Anthropic works this way (every `api.anthropic.com` call 200); chatgpt.com answers every Worker-forwarded request with 403 (OpenAI's bot protection), so Codex breaks. Since both engines share one container, it was reverted. Options: a separate locked-down container per engine (Claude only), or wait for direct-egress allowlists in Cloudflare Containers. Where: Sandbox DO, `entry.ts`.

## Attachments

7. **Video audio track.** Video reaches API engines only as a note. Extracting the audio for Whisper needs a decoder the Worker does not have; revisit with Cloudflare Media Transformations or the sandbox's ffmpeg. Where: `@kriyabot/attachments/load`.

## Local-dev caveats (not code)

- Colima now runs x86 images through Rosetta (`colima start --vz-rosetta`, Rosetta 2 installed 2026-11-06). Before that, QEMU lacked AVX and Codex's code-mode host was killed (`SIGKILL`).
