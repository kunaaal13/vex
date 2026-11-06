# Cross-cuttings

Small follow-ups deferred while building, each judged easy to add later. When one is done, delete its entry in the same change. Bigger deferred work lives in `docs/architecture.md` (§14 Extension points).

## Chat and turns

1. **Merge reasoning deltas.** Every reasoning delta is its own event row today (a gpt-oss reply produced 83 events). Coalesce consecutive `reasoning` deltas of a turn before appending. Where: `BotAgent.append` / `@kriyabot/chat/event-store`.
2. **Tool history in context.** `buildContext` passes only finished text messages, so the model never sees earlier turns' tool calls and results. Fold `tool_start`/`tool_end` into the history it builds. Where: `@kriyabot/chat/context`.
3. **Bot edit form.** Name, role and face can only be changed over RPC (`UserHub.updateBot` already accepts them). Add an edit dialog. Where: `apps/web/src/pages/chat`.
4. **Codex system prompt.** `codex-acp` advertises a `systemPrompt` session capability; the persona is still prepended to the first prompt of a new session. Where: `@kriyabot/engines/acp-client` (`runAcpTurn`).

## Tools and approvals

5. **Per-tool allowlist.** A bot gets a whole MCP server on or off (`bot_mcp_servers`). Allow choosing single tools. Where: UserHub schema + `mcpToolDefs`.
6. **Card reminder.** Unanswered approval cards only expire (24 h, `CARD_TTL_SECONDS`). Add the 4 h push reminder once Web Push exists. Where: `BotAgent.approve`.
7. **Codex's own tools bypass our cards.** `codex-acp` starts sessions in its "agent" mode (Auto review): Codex's Guardian approves its own shell commands and edits, even `rm -rf` the user asked for, so only Kriyabot's tools (via `/gw/mcp`) reach our approval cards. Tried and not effective in that mode: `[features] guardian_approval = false`, `approvals_reviewer = "user"`, `~/.codex/rules/*.rules` with `decision = "prompt"`. The modes that do ask the user (`read-only`, `workspace-write`) run commands through Codex's bwrap sandbox, which needs user namespaces that local Docker blocks; Cloudflare's VM-based containers may allow it. Next: on a deploy, try `session/set_mode` to `workspace-write`. Where: `@kriyabot/engines/acp-profiles`, `acp-client`.
8. **Duplicate tool chips for gateway calls.** A Codex call to a Kriyabot tool shows twice: Codex's own `mcp.kriyabot.<tool>` chip and the gateway's chip. Drop ACP tool events whose name starts with `mcp.kriyabot.`. Where: `@kriyabot/engines/acp-events`.

## Engines and sandbox

9. **Login survives DO eviction.** A device-code sign-in lives in the Sandbox DO's memory; the UI's 3 s poll keeps the DO awake, but if it is evicted mid-sign-in the user starts again. Persist the pending login if this bites. Where: `Sandbox.startLogin`.
10. **Smaller instance.** The sandbox runs on `standard-1` (4 GiB). Measure whether `basic` (1 GiB, ~¼ the memory cost) fits. Where: `Sandbox.container()`.
11. **Egress allowlist.** The sandbox can reach the whole internet; a prompt injection could exfiltrate the CLI's login. Allow only vendor domains (`interceptOutboundHttp` / outbound rules). Where: Sandbox DO.
12. **Key rotation.** Rotating `MASTER_KEY` makes every sealed secret unreadable. Add a re-seal migration (decrypt with old, seal with new). Where: `@kriyabot/vault`, UserHub.

## UI polish

13. **Remaining native selects.** Settings provider dropdown and the per-server rule picker are still native `<select>`; move them to shadcn `Select`. Where: `pages/settings/ui/settings-page.tsx`, `pages/chat/ui/tool-access.tsx`.
14. **Masked key display.** Settings shows a key's last 4 characters, meaningless for a pasted `auth.json` (`3Z"}`). Show "saved" for login files. Where: `UserHub.setApiKey` / settings page.
15. **Devtools overlap (dev only).** The TanStack devtools button covers the Send button. Move it or hide it in the chat layout. Where: `routes/__root.tsx`.

## Local-dev caveats (not code)

- Colima now runs x86 images through Rosetta (`colima start --vz-rosetta`, Rosetta 2 installed 2026-11-06). Before that, QEMU lacked AVX and Codex's code-mode host was killed (`SIGKILL`).
