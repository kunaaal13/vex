# Cross-cuttings

Deferred work, grouped by area, smallest first within each group. Delete completed entries in the same change. When a proposal needs a longer design, put it in a focused document linked from its entry and label it proposed; [architecture](architecture.md) describes the current implementation. Refer to entries by name, not number: the formatter renumbers the list.

Ideas from other projects cite their source as `[repo: path]` so the details can be looked up when an entry is picked up. Repos: `fayazara/coworkers`, `nightly-labs/openbot`, `pingdotgg/t3code`, `Emanuele-web04/synara`, `nuphos/nuphos`, `elie222/rakazo`, `MatiSolina/busy`, and xAI's Grok Bot. Not pursued: shopping, Spaces and team multiplayer, spending limits, cross-owner agent connections, a full Linux desktop per bot.

## Follow-ups from shipped work

1. **The activity report's rollup and its desktop surface.** The turn ledger answers
   `GET /api/v1/instance-activity` by scanning the whole window, which stops being a request-sized
   query past roughly a million turns a month; add a `turn_ledger_day` rollup written alongside the
   ledger, then a chart on the People page. The ledger is off unless `ANALYTICS_DATABASE_URL` is set,
   and putting it in D1 behind the same boundary is cheaper below the crossover in [data](data.md).
   Where: `@vex/server/analytics`, `apps/api/server/api/reads.ts`, `pages/settings/ui/people-page.tsx`.

2. **Reactions in rooms.** Rooms do not show reactions; the bot cannot unpin. Where: RoomAgent, `pages/rooms`.
3. **Codex subagent steps.** Codex's `spawnAgent` shows as a subagent row with no steps: its steps need the ACP `subagents` client capability (native child sessions). Where: `@vex/engines/acp-client`, `acp-events`.
4. **Projects: what is left.** The setup command's output reaches the chat when it ends, not as it runs (tool events carry no partial output); a project chat gets none of the bot's Vex skills (writing them would touch the user's repository; the CLI still loads the computer's own); the add-project browser cannot make a folder or show hidden ones; a worktree is never removed on its own (only when its chat is deleted and the user says so), and nothing lists worktrees whose chats are gone. Where: `packages/runner/src/projects/worktree.ts` (internal), `workspace`, `features/add-project`.
5. **Bot self-edit notice.** "Updated its instructions" covers Vector's `bot_update` only; if ordinary bots get a tool to edit their own role, record before and after the same way. Where: `packages/server/src/vector`, timeline.

## Engines and sandbox (check on the next deploy)

4. **Local provider engines.** Ollama and LM Studio presets are pinned at loopback with no key (`packages/core/src/engines/presets.ts`), but API engines run in the Worker, which cannot reach the user's machine, so they are left out of `ENGINES`. Add an API engine path to the runner: a turn envelope that carries a pinned base URL, the same streaming events the Worker driver emits, and model listing over the runner socket. The custom endpoint refuses a local address for the same reason, so this path is also what makes a self-hosted model usable. Where: `@vex/core/protocol/runner`, `packages/runner`, `@vex/core/engines/catalog`.

5. **Codex's own tools bypass our cards in the cloud sandbox.** On the runner Codex runs `read-only` (`runnerAcpMode`), so edits, commands and network use ask on our cards. In the sandbox `codex-acp` stays in "agent" mode, where Codex approves its own commands, because `read-only` and `workspace-write` need bwrap and local Docker blocks its user namespaces. Check whether Cloudflare's VM-based containers allow bwrap, then set `acpMode: "read-only"`. Where: `@vex/core/engines/catalog`, `acp-profiles`.
6. **Smaller instance.** The sandbox runs on `standard-1` (4 GiB, ½ vCPU); one turn peaks at ~360 MiB (Codex) or ~340 MiB (Claude Code), so `basic` (1 GiB, ¼ vCPU) fits one or two turns. Measure turn time on `basic`. Where: `Sandbox.container()`.
7. **One engine's sandbox turns run one at a time.** A CLI's state folder holds its skills folder and its rotating login, so two turns on one engine would rewrite each other's skills and lose a refresh. `SandboxExecution` queues them per engine and hands a queued turn the newest login a CLI wrote. Give each turn its own skills folder and login copy (the CLI's session history must stay shared for resume), then reconcile the refreshed login back so turns can run in parallel. Where: `sandbox/execution.ts`, `acp-profiles`.
8. **Egress allowlist.** The sandbox reaches the whole internet, so an injected prompt could exfiltrate the CLI's login. Tried: `enableInternet: false` plus `interceptOutboundHttps` to a `SandboxEgress` entrypoint, trusting the containers CA (`SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`). Anthropic works; chatgpt.com answers Worker-forwarded requests with 403, so Codex breaks, and both share one container. Options: a locked-down container per engine, or wait for direct-egress allowlists. Where: Sandbox DO, `entry.ts`.
9. **Add a machine over SSH.** The [runner installer](../apps/runner/README.md) already pairs a macOS or Linux computer from that computer's shell. An SSH option in Settings → Computers could run the same installer on a VPS. Use the user's system SSH configuration, keys and agent. Keep the host-key check and show interactive prompts. The runner connects out to Vex once paired. [hardbeat920/monocode: `docs/remote-access.md`; t3code: `docs/user/remote-access.md`] Where: `apps/runner`, desktop main, Settings → Computers.

   The [Windows preview](../apps/runner/README.md#windows-foreground-preview) runs in the foreground. A Windows login service and crash recovery are pending.

10. **Several accounts per engine.** Use one account until it nears a limit, then the one that resets first. UserHub stores one sealed credential per `provider` in `api_keys`, including one sandbox sign-in per subscription CLI. [openbot: `agent/provider-account-pool.ts`] Where: UserHub, Sandbox credentials.
11. **Fast path.** Answer short, action-free messages without starting a CLI, with one `escalate` tool whose status replaces the loader; first token under 1.2 s. [busy: `docs/fast-path.md`]

## InstaBox pilot

The $29 Vex subscription is designed to include one persistent, Vex-managed cloud computer per user. The
user's bots share that computer. Provision it on first cloud use, reuse it by user ID, and
suspend it when idle. The operator pays the provider bill. User-owned computers and model
credentials remain separate.

Start with the smallest paid InstaBox size (2 vCPU, 4 GiB RAM, 20 GiB disk). At published
rates, compute costs $0.017 per active hour and 20 GiB costs about $1.61 per 30.5-day month
once it is outside the workspace's included disk allowance. The shared plan fee and egress
are additional. Measure active time, idle time, disk, and egress per subscribed user before
changing the size or baking an image. Confirm that the Vex workspace agreement permits the
customer-facing service before enabling it. See [pricing](https://instabox.sh/pricing) and
[terms](https://instabox.sh/terms).

InstaBox sets the initial disk by VM size. A disk shrink needs a stop and sufficient headroom for
the files. A grow can run online. CPU and RAM changes take a stop and restart. The managed VM
keeps the smallest size and wakes for turns from suspension. See the [runner setup](../apps/runner/README.md#vex-cloud-computers)
and [InstaBox machine limits](https://instabox.sh/docs/concepts).

6. **Only a turn wakes the box.** Folder listing, git actions, view previews, file restore and model listing all need the runner's socket, so a paused InstaBox reads as offline for everything except a turn, in Settings too. Waking it for those needs a lease that is not a turn. Where: `runner-hub/requests.ts`, Settings → Computers.
7. **The lease is shorter than the machine's own cap.** InstaBox allows up to 15 continuous minutes and the pilot takes a 10-minute lease with no renewal, so a long turn is killed at 10. `checkLimits` already parses `maxRunMinutes` and does not use it: either ask for that many seconds or renew halfway, once InstaBox confirms a longer TTL (or a second `PUT` on the same lease) is accepted. Where: `runner-hub/instabox.ts`.
8. **A CLI outlives a restarted `Sandbox`.** Running turns are held in the Durable Object's memory, so after a deploy or an eviction `stopTurn` finds nothing and the cloud sandbox's CLI keeps working until it exits or the container idles out. Where: `sandbox/execution.ts`.

## Approvals and safety

13. **Guard inference hosts.** `@vex/runner/guard` defines one contract and only the HTTP runtime exists: the points a reviewer saves today come from a sidecar URL the desktop runner host reads. An in-process ONNX session (int8 on CPU, FP16 on GPU) is one more `GuardRuntime` once a model revision is pinned, and the 0.2/0.65 bands need calibration per deployment before either is trusted. Where: `packages/runner/src/guard.ts`, runner host, sandbox image.
14. **Conditional standing rules.** A rule can name a target (email, domain, URL, path) and a category, and those two match without a model. An amount or a repo has no structured form yet, so such a rule reaches the reviewers as prose. Where: `@vex/core/protocol/permissions`, `standing_permissions`.
15. **Read-only consultations.** A consulted bot gets no web fetch, MCP or memory writes and cannot consult further. [busy: `docs/consultations.md`] Where: `message_bot`.
16. **Vault fill for browser forms.** Logins, TOTP codes, cards and addresses go from a card straight into page fields; the model never sees them, capture is blocked during entry and fields are cleared after submit; `request_vault_item` asks for a missing one. [busy: `tools/request_form.ts`; openbot: `browser-card-fill.ts`] Where: `packages/server/src/browser`, `packages/server/src/vault`.

## Chat

20. **Turn trace and spend.** One timeline per turn of thinking, tool calls and subagents with duration, tokens and cost; per-bot spend, chat vs background; usage by model with cache savings. [openbot: `agent/turn-traces.ts`; busy: `docs/chat-observability.md`; coworkers: `agents/spend.ts`; t3code: `docs/user/usage.md`] Where: over the `events` log, UserHub usage.
21. **Short-lived helpers.** Throwaway helpers, optionally in the background, as Running / Done rows; or child chats that archive when idle. [rakazo: `background-helpers.ts`; nuphos: `preview-tools/threads.ts`] Where: BotAgent.
22. **Plans with delegated steps.** Up to 20 steps, each with an owner, acyclic dependencies and required evidence, revision-checked, with dispatch budgets; the plan posts as a card with Start, a smaller alternative and Cancel. Do with Room task tree and Pipelines. [busy: `docs/agent-plans.md`; openbot: `acknowledge_request`]
23. **Library page.** Every file and picture from all chats in one grid, with search, type filter and folders bots can file into. [openbot] Where: R2 attachments.

## Performance

Measured on the renderer benchmark (`bun apps/desktop/scripts/perf/run.ts`); each entry names the
metric it moves. A change that improves a metric should rewrite the baseline with `perf:update`
(see the [desktop README](../apps/desktop/README.md#renderer-benchmark)).

1. **Orb painting is still redrawn per dot.** Every visible avatar paints its stock frame once per
   rendered frame, one `fillStyle` string, `beginPath`, `arc` and `fill` per dot (~720 of them).
   Bucketing the ink into one path per shade measured 3.5x faster, but composites overlapping dots
   once and so is not pixel-identical: it needs a visual check before it lands. Where:
   `thinking-orbs`' `paint`, `shared/hooks/use-avatar-renderer.ts`.
2. **The transcript outline ships the chat's text on every open.** `messageTrail` pages 500 rows at
   a time and the rail is usually collapsed, so a long chat pays ~300 KB of text to draw a list of
   jumps. Fetch it when the rail opens. Where: `shared/api/bot-thread.ts`, `features/chat-outline`.
3. **Home repaints a full-surface shader at 30fps while idle.** The dotted ambient background is the
   default style and animates whether or not anything on the page changed. Demote it to a still
   frame after a few seconds without input, as the avatar scheduler already does for scroll.
   Where: `features/ambient-background`, `shared/lib/use-background-style.ts`.
4. **The nightly upload sweep wakes every bot and room.** `sweepUploads` runs per user hub and each
   bot answers with a scan of `messages` plus a `json_extract` over every `tool_end`. Move the
   reference counts to a table written when an attachment is used. Where: `user-hub/account.ts`,
   `bot-agent/conversation/chats.ts`.
5. **Run context is rebuilt from the whole thread on every tool call.** `threadToolEvents` parses
   every tool event of the thread to answer a question about the last 24; the read that remains is
   bounded, the permission base is not. Build it once per turn and append. Where:
   `bot-agent/permissions.ts`, `packages/server/src/chat/history-store.ts`.
6. **Checkpoint capture sits in front of the first token.** `beginCheckpoint` runs 8 git
   invocations and is awaited before the CLI is spawned, though its deadline is a second or more
   away. Hand it to `runAcpTurn` as a promise started before the prompt. Where:
   `packages/runner/src/projects/checkpoints.ts`, `runner/runner.ts`.
7. **The live projection grows for the life of a chat.** `useBotThread` only ever folds into one
   `ThreadView`; the windowing above it stops the DOM growing but not the model. `trim`, `trimView`
   and `cutTurnOf` are implemented and tested there, and the scroll layer can request a cut, but
   wiring it up breaks `?at=` jumps to a trimmed message and the transcript's jump and stream-hold
   scenarios: the jump path gives up instead of paging back to the cut. Wire it after the jump path
   pages to a seq the projection no longer holds. Where: `shared/api/bot-thread.ts`,
   `pages/chat/ui/transcript-rows.tsx`.
8. **Closed edit rows render their whole diff.** A tool chip's `<details>` mounts `CallDetails`
   while closed, so a 1,500-line edit renders all 1,246 diff lines (23,000 shadow nodes) on chat
   open: ~780 ms of long tasks on an M1 (`diff-open.longTaskMs`, `diff-open.collapsedDiffLines`).
   Mounting the diff on first open would move that cost to the expand. Where:
   `entities/timeline/ui/timeline-items.tsx`.

## Rooms

25. **Room task tree.** Each room request is a task with an owner, revision, dependencies and parent; `room_assign` makes a child task, `room_transfer` changes the owner and bumps the revision. At most 8 assignments per root task (then it pauses for Continue or Reassign, replacing `MAX_BOT_TURNS`) and 2 active per room. Controls: Stop, Resume, Reassign, Cancel, Archive. [openbot: `channel-service.ts`; rakazo: `ticket-tools.ts`] Where: `packages/core/src/rooms`, RoomAgent.
26. **Rule-first room routing.** Before a model picks who answers: an explicit recipient, a leading `@A @B` or `@everyone`, a reply to a message with a task, a follow-up phrase for the only open task, a one-member room. Then a tool-less call to a lead bot picks and posts a routing receipt. [openbot: `channel-service.ts` `#recipients`] Where: `packages/core/src/rooms`.
27. **Room memory, instructions and routines.** `channel_remember`, `channel_set_instructions`, `channel_create_routine`, and a rolling summary in each turn's context. Do with Room task tree. [openbot: `channel-tools.ts`] Where: RoomAgent.

## Triggers and automation

31. **Routine extras.** A model per routine; coalescing, backoff and lateness; missed cron runs reported; an ICS feed of runs. [rakazo; nuphos: `trigger-missed-runs.ts`; openbot: `routine-feed-ics.ts`] Where: `packages/server/src/routines`.
32. **Pipelines.** A fixed chain of up to 10 steps (bot, approval, bot …), optionally on a schedule, with its own page and run history; the first step is a bot, Stop records the run as cancelled. [coworkers: `agents/pipelines.ts`; openbot: "Routine flows"] Where: new automation domain modules, UserHub.
33. **Desk feedback loop.** Useful / Not useful with a reason, snooze and dismiss on Desk cards; recent verdicts go into check-in and routine prompts; after 5 "not useful" a tune turn writes rules into memory with an Undo card. [coworkers: `docs/desk-plan.md`, a plan only]

## Tools, browser and connectors

34. **`connect_app`.** The bot offers a card to connect a directory server; the turn waits until the user connects or declines, and the result lists the new tools. [coworkers: `connect_app`] Where: `@vex/core/connectors/mcp/directory`, cards.
35. **Media tools.** `generate_image`; `read_video` (metadata, frames, transcript). [rakazo; openbot: `video-reader.ts`]
36. **Browser tool robustness.** Repair Playwright-style arguments; detect bot checks; reject cookie banners; wait for skeletons to settle; `fill_fields`, `select_option`, `wait_for`; page `alert` / `confirm` go to the bot through `handle_dialog`; optionally `run_script` in a QuickJS sandbox. [openbot: `browser-tool-input.ts`, `browser-challenge.ts`, `browser-consent.ts`] Where: `packages/server/src/browser`.
37. **More web tools.** `browser_extract` against a schema, `browser_links`, `browser_scrape`, `browser_pdf`, and a background `browser_crawl` that wakes the bot with pages saved as files. [coworkers: `agents/web-tools.ts`] Where: `packages/server/src/browser`.
38. **MCP Apps.** Render a server's `ui://` resources in a sandboxed frame through the official AppBridge; app-only tools are hidden from the model and writes confirm. [busy: `docs/mcp-apps.md`] Where: the view frame, UserHub MCP client.
39. **Bot-built apps.** `save_app` builds a small site over data collections with a share link; visitors' edits wake the bot. First step: read-only share links for `render_html` views. [coworkers: `agents/app-access.ts`; rakazo: `save_page`] Where: new app-publishing domain modules.

## Bots, skills and memory

41. **Memory tied to a site**, recalled when the browser opens it. [openbot: `browser-tab-operations.ts`]
42. **Semantic recall.** An embeddings index over history, memory provenance (author, chat, turn, when) and how often each memory was applied. [busy: `history-embeddings.ts`; nuphos: `memory-slots/`] Where: Vectorize beside `memory_fts`.
43. **Hash-locked skill installs.** A sha256 per installed file gives installed / modified / needs-repair / update-available; a skill the user modified is not overwritten unless forced; `skill_save` needs the expected revision. [openbot: `skill-marketplace-service.ts`] Where: `packages/server/src/skills`, UserHub.
44. **One operations registry.** Each management operation defined once (zod input, level `read` / `act` / `manage`, effect read / write / destructive) and exposed as a Vector tool, an MCP tool and a browser call, with a ceiling rule (a caller cannot grant more than it has) and `clientRequestId` replays. [coworkers: `control/operation.ts`, `control/access.ts`] Where: `packages/server/src/vector`, `/mcp`, UserHub.
45. **Fleet tools for any bot.** A per-bot "Manage other bots" switch gives `list_fleet`, `set_child_instructions` (always a card), `set_child_bot_model`, `create_child_routine` and `archive_bot`, only in runs the owner started. Extends One operations registry. [rakazo: `fleet-tools.ts`]
46. **Import from Grok Bot, Hermes or OpenClaw.** The user picks instructions, memory, skills and routines; routines arrive paused. [openbot: `resources/agent-import/`; rakazo: `agent-import/`] Where: UserHub `createBot`, templates.

## Large

48. **Chat platform bridges.** Slack, Discord and Telegram through one seam (an adapter for sending, a transport for receiving, one DO per linked workspace); inbound text is untrusted; only the person who started a turn can press its buttons; routine results can post there too. [openbot: `src/backend/messaging/`; rakazo: `docs/messaging-apps.md`; nuphos: `session-pickup.ts`] Where: new messaging domain modules.
49. **Voice.** Replies read aloud per bot, realtime calls, and `call_user`. [rakazo: `docs/voice-and-calls.md`]
50. **Meetings.** Join and leave through Recall.ai; speech arrives as messages; the bot can type in the meeting chat. [nuphos: `lib/meetings/recall.ts`]
51. **The user's own computer.** Shell and native apps from the desktop app, approved per app. [nuphos: `local_cua`; rakazo: `user-computer-tools.ts`] Where: local runner.
52. **Cloud projects.** A project that is a GitHub repository cloned in the user's cloud sandbox, for bots that run in the cloud. Not built: the sandbox's `/workspace` is lost whenever the container restarts (10 idle minutes, a deploy, an eviction), so a clone, its uncommitted work and a worktree would vanish between turns, and the checkpoints that make revert safe live there too. Plan:
    1. **Storage first.** Persist each project's folder outside the container: a tarball of the work tree plus `.git` in R2 at `u/<userId>/projects/<projectId>.tar.zst`, restored at the first turn after a cold start and saved after every turn (also after a failure or stop), with a size cap per project (say 1 GiB) and a refusal past it. A turn takes a lease on the project (Sandbox DO storage) so two chats never restore over each other. Or wait for Cloudflare container volumes and mount one per user.
    2. **Clone.** `projects.kind = 'github'` with `repo` (`owner/name`) and no `runner_id`. Clone with a token the user grants for that one repository only: a GitHub App installation token (short-lived, minted by the UserHub per turn, written into the container's git credential helper for the turn and removed after), never a personal token kept in the container, so the container retains no long-lived Vex credentials outside a turn.
    3. **Turns.** `Sandbox.runAcpTurn` takes `cwd = /workspace/projects/<projectId>` (or `.vex/worktrees/<slug>` inside it), restores it, runs, checkpoints with a shadow repository under `/workspace/.checkpoints/projects/`, saves it back. The same `ChatProject` binding, `projectTurn` (refusing a cloud project on a runner bot and the reverse) and approval relax apply.
    4. **Git actions.** Commit as today; push and open a pull request through the GitHub API with the same installation token from the UserHub, not `gh` in the container.
    5. **Limits.** Restore and save time per turn (measure on a medium repository), R2 storage per user, and the egress allowlist (Engines and sandbox) for `github.com`.
       Where: Sandbox DO, `packages/server/src/projects`, UserHub (GitHub App sign-in), R2.
53. **Remote code tasks.** Pick a repo, `start_code_task`, steer and cancel it, a diff card and a pinned completion notice. [busy: `docs/code-tasks.md`]

## Parked

53. **Email.** Parked by the user (2026-11-07). Plan: a D1 `email_routes` table (address → user, bot), the Worker's `email()` handler with `postal-mime`, a sender allowlist per bot, a background turn in the bot's "Email" chat; replies need a `send_email` binding; DKIM check on inbound. [rakazo: `email-inbound.ts`] Where: `entry.ts`, `packages/server/src/triggers`, D1.
