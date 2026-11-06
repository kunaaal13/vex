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
7. **Stricter Codex gating.** Codex runs with `approval_policy = "on-request"` (its auto-review asks only for risky actions), looser than our default "ask before edits". Map per-bot approval levels onto Codex's modes. Where: `@kriyabot/engines/acp-profiles` (`CODEX_CONFIG`) + rules.
8. **Per-turn gateway token.** Mint a `/gw/mcp` turn token at each CLI turn's start and pass the gateway as an MCP server, so Codex can use memory, `web_fetch` and the user's MCP servers. Where: `BotAgent.runCliTurn`, `acp-client` (`mcpServers`), container egress to the Worker.

## Engines and sandbox

9. **Guided login.** Users paste `~/.codex/auth.json`. Drive `codex login --device-auth` inside the sandbox and show its link and code instead. Where: Sandbox DO (PTY exec) + Settings.
10. **Smaller instance.** The sandbox runs on `standard-1` (4 GiB). Measure whether `basic` (1 GiB, ~¼ the memory cost) fits. Where: `Sandbox.container()`.
11. **Egress allowlist.** The sandbox can reach the whole internet; a prompt injection could exfiltrate the CLI's login. Allow only vendor domains (`interceptOutboundHttp` / outbound rules). Where: Sandbox DO.
12. **Key rotation.** Rotating `MASTER_KEY` makes every sealed secret unreadable. Add a re-seal migration (decrypt with old, seal with new). Where: `@kriyabot/vault`, UserHub.

## UI polish

13. **Remaining native selects.** Settings provider dropdown and the per-server rule picker are still native `<select>`; move them to shadcn `Select`. Where: `pages/settings/ui/settings-page.tsx`, `pages/chat/ui/tool-access.tsx`.
14. **Masked key display.** Settings shows a key's last 4 characters, meaningless for a pasted `auth.json` (`3Z"}`). Show "saved" for login files. Where: `UserHub.setApiKey` / settings page.
15. **Devtools overlap (dev only).** The TanStack devtools button covers the Send button. Move it or hide it in the chat layout. Where: `routes/__root.tsx`.

## Local-dev caveats (not code)

- Colima runs x86 images under emulation without AVX. Claude Code (set aside) crashed and Codex's code-mode host gets `SIGKILL`, so Codex tool execution is untested locally until Colima uses Rosetta (`colima start --vz-rosetta`) or the app is deployed.
