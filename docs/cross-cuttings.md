# Cross-cuttings

Deferred work, grouped by area, smallest first within each group. When one is done, delete its entry in the same change; when one grows past a few lines of design, move it into `docs/architecture.md` (§14 Extension points). Refer to entries by name, not number: the formatter renumbers the list.

Ideas from other projects cite their source as `[repo: path]` so the details can be looked up when an entry is picked up. Repos: `fayazara/coworkers`, `nightly-labs/openbot`, `pingdotgg/t3code`, `Emanuele-web04/synara`, `nuphos/nuphos`, `elie222/rakazo`, `MatiSolina/busy`, and xAI's Grok Bot. Not pursued: shopping, Spaces and team multiplayer, spending limits, cross-owner agent connections, a full Linux desktop per bot.

## Follow-ups from shipped work

1. **An expired question ends the turn.** When an `ask_user` card expires (or the turn is interrupted while it waits), the turn can carry on and reply as if it had asked. It should end, or tell the model plainly that nobody answered. Where: BotAgent `questions.ts`, `@kriyabot/tools/ask-user`.
2. **Pins and reactions in rooms.** Rooms show neither; the bot cannot unpin. Where: RoomAgent, `pages/rooms`.
3. **Codex subagent steps.** Codex's `spawnAgent` shows as a subagent row with no steps: its steps need the ACP `subagents` client capability (native child sessions). Where: `@kriyabot/engines/acp-client`, `acp-events`.
4. **Bot self-edit notice.** "Updated its instructions" covers Karta's `bot_update` only; if ordinary bots get a tool to edit their own role, record before and after the same way. Where: `@kriyabot/karta`, timeline.

## Engines and sandbox (check on the next deploy)

5. **Codex's own tools bypass our cards in the cloud sandbox.** On the runner Codex runs `read-only` (`runnerAcpMode`), so edits, commands and network use ask on our cards. In the sandbox `codex-acp` stays in "agent" mode, where Codex approves its own commands, because `read-only` and `workspace-write` need bwrap and local Docker blocks its user namespaces. Check whether Cloudflare's VM-based containers allow bwrap, then set `acpMode: "read-only"`. Where: `@kriyabot/engines/catalog`, `acp-profiles`.
6. **Smaller instance.** The sandbox runs on `standard-1` (4 GiB, ½ vCPU); one turn peaks at ~360 MiB (Codex) or ~340 MiB (Claude Code), so `basic` (1 GiB, ¼ vCPU) fits one or two turns. Measure turn time on `basic`. Where: `Sandbox.container()`.
7. **Egress allowlist.** The sandbox reaches the whole internet, so an injected prompt could exfiltrate the CLI's login. Tried: `enableInternet: false` plus `interceptOutboundHttps` to a `SandboxEgress` entrypoint, trusting the containers CA (`SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`). Anthropic works; chatgpt.com answers Worker-forwarded requests with 403, so Codex breaks, and both share one container. Options: a locked-down container per engine, or wait for direct-egress allowlists. Where: Sandbox DO, `entry.ts`.
8. **Add a machine over SSH.** Today a second computer needs the repo and `bun run runner pair …` typed by hand. Our runner dials out to RunnerHub, so SSH only installs, pairs and updates it: no port forward, tunnel or Tailscale, and it keeps working after the laptop closes. Steps:
   1. Self-contained `kriya-runner-{darwin,linux}-{arm64,x64}.tar.gz` (Node, the runner, both adapters) with `.sha256`, published beside the desktop release.
   2. Settings → Runners → Add runner → Over SSH: `user@host` or an SSH alias, optional name. The main process uses the system `ssh` with the user's config, keys and agent; host-key checks and password prompts show in the app, passwords never saved.
   3. Setup: `uname -sm`, download the archive matching the app's version and verify its checksum, `createRunnerPairing` → the runner's `pair`, `install` as a service (`loginctl enable-linger` on Linux), and `sh -lc 'command -v claude codex'` to report which CLIs it found.
   4. The runner row shows "via SSH user@host" and its version; **Update runner** installs the matching version and restarts the service; **Remove** uninstalls the service and revokes the pairing.
   5. Without SSH: a one-line `curl -fsSL <origin>/runner/install.sh | sh -s -- <code>`.

   Later: Windows (Task Scheduler), signing in to the CLIs on that machine from the app, choosing its working folder. [hardbeat920/monocode: `docs/remote-access.md`, `crates/monocode-core/src/remote/ssh.rs`, `host/service.ts`; t3code: `docs/user/remote-access.md` "Desktop-managed SSH"] Where: `apps/runner`, `@kriyabot/runner`, desktop main, Settings → Runners, release workflow.

9. **Engine and model fallback.** On a usage limit, missing credits, an expired sign-in or a provider error, move to the next ready model or engine from an ordered list, skipping one that failed recently or whose window resets soon. A chat that moves between CLIs (Claude Code → Codex) gets a budgeted handoff (~16k tokens: the original request, recent turns, command outcomes; `transcriptForCli` builds most of it) and a divider. [openbot: `agent/model-tools.ts`; nuphos: `runtime-fallback.ts`, `conversation-runtime-move.ts`; coworkers: `agents/models.ts`] Where: BotAgent turns, a `bots` column.
10. **Plan quota for bots.** Probe each engine's 5-hour and weekly windows (cached 10 minutes, with history) and give bots a tool to pick an engine with room left; today only the user sees the rings. [nuphos: `runtime-quota*.ts`] Where: UserHub `planUsage`, Karta.
11. **Several accounts per engine.** Use one account until it nears a limit, then the one that resets first. `engine_accounts` is keyed by `engine_id` today. [openbot: `agent/provider-account-pool.ts`] Where: UserHub, Sandbox credentials.
12. **Crash reconciliation by delivery id.** Send the message's `client_id` with every CLI turn; after a sandbox or runner restart, read the CLI session's history to tell whether that turn ran before re-running or failing it. [openbot: `agent/boot-recovery.ts`] Where: Sandbox DO, RunnerHub, `acp-client`.
13. **Fast path.** Answer short, action-free messages without starting a CLI, with one `escalate` tool whose status replaces the loader; first token under 1.2 s. [busy: `docs/fast-path.md`]

## Approvals and safety

13. **Approval rules with conditions.** Allow under conditions (a recipient domain, an amount, a repo) beside the one mode per action class. Where: `@kriyabot/rules/decide`, `rules` table.
14. **Auto-approval by a model.** A model checks each action against what the owner asked for; off-task or irreversible actions still ask; memory saves after reading outside content are judged separately; Preview dry-runs a rule. Extends Approval rules with conditions and the approval mode. [rakazo: `auto-review.ts`, `docs/approvals.md`]
15. **Read-only consultations.** A consulted bot gets no web fetch, MCP or memory writes and cannot consult further. [busy: `docs/consultations.md`] Where: `message_bot`.
16. **Secrets redacted from streamed output.** [nuphos: `streamed-token-redaction.ts`] Where: BotAgent stream.
17. **Vault fill for browser forms.** Logins, TOTP codes, cards and addresses go from a card straight into page fields; the model never sees them, capture is blocked during entry and fields are cleared after submit; `request_vault_item` asks for a missing one. [busy: `tools/request_form.ts`; openbot: `browser-card-fill.ts`] Where: `@kriyabot/browser`, `@kriyabot/vault`.

## Chat

18. **Suggested next prompt** in the composer. [t3code]
19. **Side chats.** `/btw` opens a fork with the chat's context while the main chat keeps working; Bring back folds what was learned in; idle side chats expire. [t3code: `docs/user/thread-sidebar.md`] Where: `branchThread`, the `/` menu.
20. **Second opinion.** `/second opinion` brings a bot on another model in; guest and host answer once each per round; the user steps in or presses Continue; the conclusions stay in the chat. [busy: `docs/second-opinion.md`] Where: RoomAgent.
21. **Turn trace and spend.** One timeline per turn of thinking, tool calls and subagents with duration, tokens and cost; per-bot spend, chat vs background; usage by model with cache savings. [openbot: `agent/turn-traces.ts`; busy: `docs/chat-observability.md`; coworkers: `agents/spend.ts`; t3code: `docs/user/usage.md`] Where: over the `events` log, UserHub usage.
22. **Short-lived helpers.** Throwaway helpers, optionally in the background, as Running / Done rows; or child chats that archive when idle. [rakazo: `background-helpers.ts`; nuphos: `preview-tools/threads.ts`] Where: BotAgent.
23. **Plans with delegated steps.** Up to 20 steps, each with an owner, acyclic dependencies and required evidence, revision-checked, with dispatch budgets; the plan posts as a card with Start, a smaller alternative and Cancel. Do with Room task tree and Pipelines. [busy: `docs/agent-plans.md`; openbot: `acknowledge_request`]
24. **Library page.** Every file and picture from all chats in one grid, with search, type filter and folders bots can file into. [openbot] Where: R2 attachments.

## Rooms

25. **Room task tree.** Each room request is a task with an owner, revision, dependencies and parent; `room_assign` makes a child task, `room_transfer` changes the owner and bumps the revision. At most 8 assignments per root task (then it pauses for Continue or Reassign, replacing `MAX_BOT_TURNS`) and 2 active per room. Controls: Stop, Resume, Reassign, Cancel, Archive. [openbot: `channel-service.ts`; rakazo: `ticket-tools.ts`] Where: `@kriyabot/rooms`, RoomAgent.
26. **Rule-first room routing.** Before a model picks who answers: an explicit recipient, a leading `@A @B` or `@everyone`, a reply to a message with a task, a follow-up phrase for the only open task, a one-member room. Then a tool-less call to a lead bot picks and posts a routing receipt. [openbot: `channel-service.ts` `#recipients`] Where: `@kriyabot/rooms`.
27. **Room memory, instructions and routines.** `channel_remember`, `channel_set_instructions`, `channel_create_routine`, and a rolling summary in each turn's context. Do with Room task tree. [openbot: `channel-tools.ts`] Where: RoomAgent.

## Triggers and automation

28. **Webhook presets.** Event triggers for GitHub, Linear and Stripe with their signature headers filled in, so routines start on events. [openbot: `docs/architecture/events.md`] Where: `@kriyabot/triggers`, webhooks card.
29. **Webhook replay window and filters.** Do with Webhook presets. Sign `timestamp.deliveryId.body`, refuse timestamps over 5 minutes off, keep delivery-id receipts 7 days; optional `eventType` and JSON-Pointer filters, with ignored deliveries logged. [openbot: `webhook-trigger.ts`] Where: `@kriyabot/triggers/webhooks`.
30. **Wake a chat on PR or issue events.** Link a GitHub PR or Linear issue to a chat as a tag coloured by its health; a finished CI run, a review, a comment from someone with write access or a state change wakes that chat, with loops suppressed. An auto-fix-CI mode waits for idle, caps retries and never merges. Extends Webhook presets. [nuphos: `docs/session-resources.md`; t3code: `PullRequestWatchService.ts`; synara: `pullRequestAutoFix/`]
31. **Routine extras.** A model per routine; coalescing, backoff and lateness; missed cron runs reported; an ICS feed of runs. [rakazo; nuphos: `trigger-missed-runs.ts`; openbot: `routine-feed-ics.ts`] Where: `@kriyabot/routines`.
32. **Pipelines.** A fixed chain of up to 10 steps (bot, approval, bot …), optionally on a schedule, with its own page and run history; the first step is a bot, Stop records the run as cancelled. [coworkers: `agents/pipelines.ts`; openbot: "Routine flows"] Where: new `@kriyabot/pipelines`, UserHub.
33. **Desk feedback loop.** Useful / Not useful with a reason, snooze and dismiss on Desk cards; recent verdicts go into check-in and routine prompts; after 5 "not useful" a tune turn writes rules into memory with an Undo card. [coworkers: `docs/desk-plan.md`, a plan only]

## Tools, browser and connectors

34. **`connect_app`.** The bot offers a card to connect a directory server; the turn waits until the user connects or declines, and the result lists the new tools. [coworkers: `connect_app`] Where: `@kriyabot/tools/mcp-directory`, cards.
35. **More connectors.** A Composio or Executor entry in the MCP directory for apps without an official server. Where: `@kriyabot/tools/mcp-directory`.
36. **Media tools.** `generate_image`; `read_video` (metadata, frames, transcript). [rakazo; openbot: `video-reader.ts`]
37. **Browser tool robustness.** Repair Playwright-style arguments; detect bot checks; reject cookie banners; wait for skeletons to settle; `fill_fields`, `select_option`, `wait_for`; page `alert` / `confirm` go to the bot through `handle_dialog`; optionally `run_script` in a QuickJS sandbox. [openbot: `browser-tool-input.ts`, `browser-challenge.ts`, `browser-consent.ts`] Where: `@kriyabot/browser`.
38. **More web tools.** `browser_extract` against a schema, `browser_links`, `browser_scrape`, `browser_pdf`, and a background `browser_crawl` that wakes the bot with pages saved as files. [coworkers: `agents/web-tools.ts`] Where: `@kriyabot/browser`.
39. **MCP Apps.** Render a server's `ui://` resources in a sandboxed frame through the official AppBridge; app-only tools are hidden from the model and writes confirm. [busy: `docs/mcp-apps.md`] Where: the view frame, UserHub MCP client.
40. **Bot-built apps.** `save_app` builds a small site over data collections with a share link; visitors' edits wake the bot. First step: read-only share links for `render_html` views. [coworkers: `agents/app-access.ts`; rakazo: `save_page`] Where: new `@kriyabot/apps`.

## Bots, skills and memory

41. **Memory tied to a site**, recalled when the browser opens it. [openbot: `browser-tab-operations.ts`]
42. **Semantic recall.** An embeddings index over history, memory provenance (author, chat, turn, when) and how often each memory was applied. [busy: `history-embeddings.ts`; nuphos: `memory-slots/`] Where: Vectorize beside `memory_fts`.
43. **Hash-locked skill installs.** A sha256 per installed file gives installed / modified / needs-repair / update-available; a skill the user modified is not overwritten unless forced; `skill_save` needs the expected revision. [openbot: `skill-marketplace-service.ts`] Where: `@kriyabot/skills`, UserHub.
44. **One operations registry.** Each management operation defined once (zod input, level `read` / `act` / `manage`, effect read / write / destructive) and exposed as a Karta tool, an MCP tool and a browser call, with a ceiling rule (a caller cannot grant more than it has) and `clientRequestId` replays. [coworkers: `control/operation.ts`, `control/access.ts`] Where: `@kriyabot/karta`, `/mcp`, UserHub.
45. **Fleet tools for any bot.** A per-bot "Manage other bots" switch gives `list_fleet`, `set_child_instructions` (always a card), `set_child_bot_model`, `create_child_routine` and `archive_bot`, only in runs the owner started. Extends One operations registry. [rakazo: `fleet-tools.ts`]
46. **Import from Grok Bot, Hermes or OpenClaw.** The user picks instructions, memory, skills and routines; routines arrive paused. [openbot: `resources/agent-import/`; rakazo: `agent-import/`] Where: UserHub `createBot`, templates.

## Large

47. **Mobile and approvals from the phone.** First step: Approve / Deny actions on our push (`POST /api/cards/answer` exists), then a PWA over the same API. [t3code, nuphos, rakazo]
48. **Chat platform bridges.** Slack, Discord and Telegram through one seam (an adapter for sending, a transport for receiving, one DO per linked workspace); inbound text is untrusted; only the person who started a turn can press its buttons; routine results can post there too. [openbot: `src/backend/messaging/`; rakazo: `docs/messaging-apps.md`; nuphos: `session-pickup.ts`] Where: new `@kriyabot/messaging`.
49. **Voice.** Replies read aloud per bot, realtime calls, and `call_user`. [rakazo: `docs/voice-and-calls.md`]
50. **Meetings.** Join and leave through Recall.ai; speech arrives as messages; the bot can type in the meeting chat. [nuphos: `lib/meetings/recall.ts`]
51. **The user's own computer.** Shell and native apps from the desktop app, approved per app. [nuphos: `local_cua`; rakazo: `user-computer-tools.ts`] Where: local runner.
52. **Remote code tasks.** Pick a repo, `start_code_task`, steer and cancel it, a diff card and a pinned completion notice. [busy: `docs/code-tasks.md`]

## Parked

53. **Email.** Parked by the user (2026-11-07). Plan: a D1 `email_routes` table (address → user, bot), the Worker's `email()` handler with `postal-mime`, a sender allowlist per bot, a background turn in the bot's "Email" chat; replies need a `send_email` binding; DKIM check on inbound. [rakazo: `email-inbound.ts`] Where: `entry.ts`, `@kriyabot/triggers`, D1.
