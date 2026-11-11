# Cross-cuttings

Small follow-ups deferred while building, each judged easy to add later. When one is done, delete its entry in the same change. Bigger deferred work lives in `docs/architecture.md` (§14 Extension points).

## Tools and approvals

1. **Codex's own tools bypass our cards in the cloud sandbox.** On the local runner Codex now runs in its `read-only` mode (`runnerAcpMode`), so every edit, command and network use asks on our cards; verified 2026-11-07. In the sandbox `codex-acp` stays in "agent" mode (Auto review), where Codex's Guardian approves its own commands, because `read-only` and `workspace-write` need Codex's bwrap sandbox and local Docker blocks the user namespaces it needs. Next: on a deploy, check whether Cloudflare's VM-based containers allow bwrap, then set `acpMode: "read-only"` for Codex. Where: `@kriyabot/engines/catalog`, `acp-profiles`.

## Accounts

2. **Email.** Parked (user's call, 2026-11-07). Plan when picked up: a D1 `email_routes` table (address → user, bot), the Worker's `email()` handler parsing with `postal-mime`, an allowlist of senders per bot (the user's own address by default), a background turn in the bot's "Email" chat; replies need a `send_email` binding. Testable locally through `/cdn-cgi/handler/email`; the real address needs Email Routing on a domain. Where: `entry.ts`, `@kriyabot/triggers`, D1.

## Engines and sandbox

5. **Smaller instance.** The sandbox runs on `standard-1` (4 GiB, ½ vCPU). Measured locally 2026-11-06 (x86 under Rosetta): one turn peaks at ~360 MiB for Codex, ~340 MiB for Claude Code, so `basic` (1 GiB, ¼ vCPU) fits one or two turns at once. Still unknown: whether ¼ vCPU makes CLI start-up and turns too slow. Measure turn time on `basic` after a deploy. Where: `Sandbox.container()`.
6. **Egress allowlist.** The sandbox can reach the whole internet; a prompt injection could exfiltrate the CLI's login. Tried 2026-11-06: start with `enableInternet: false`, route allowed vendor hosts with `container.interceptOutboundHttps("host:443", ctx.exports.SandboxEgress)` to a `WorkerEntrypoint` that `fetch`es them, and trust `/etc/cloudflare/certs/cloudflare-containers-ca.crt` (`SSL_CERT_FILE` for Codex's Rust client, `NODE_EXTRA_CA_CERTS` for the Node adapters). Anthropic works this way (every `api.anthropic.com` call 200); chatgpt.com answers every Worker-forwarded request with 403 (OpenAI's bot protection), so Codex breaks. Since both engines share one container, it was reverted. Options: a separate locked-down container per engine (Claude only), or wait for direct-egress allowlists in Cloudflare Containers. Where: Sandbox DO, `entry.ts`.

## Attachments

7. **Video audio track.** Video reaches API engines only as a note. Extracting the audio for Whisper needs a decoder the Worker does not have; revisit with Cloudflare Media Transformations or the sandbox's ffmpeg. Where: `@kriyabot/attachments/load`.

## From Coworkers and Grok Bot (reviewed 2026-11-11)

Features `fayazara/coworkers` and xAI's Grok Bot have that Kriyabot lacks. Some are bigger than a usual cross-cutting; split one out into `docs/architecture.md` when it is picked up. Done already: browser takeover, teach by demo and saved sign-ins (§7 Browser), and Desk cards (§7 Desk). Email is entry 2.

9. **Desk feedback loop.** Useful / Not useful (with a reason) on each card, snooze and dismiss. The last ~15 verdicts go into check-in and routine prompts. After 5 "not useful", a short tune turn writes rules into memory and posts an "I learned…" card with Undo (restores the memory revision). A per-bot useful rate in settings. Also a fallback card from a background reply that posted none. Builds on Desk cards (§7 Desk).
10. **Command and script watches.** A routine's watch can be a shell command or a saved script, not only a URL hash, so a quiet run costs no model call. Needs a place to run it: 14, or the sandbox for CLI bots. Where: `@kriyabot/routines/watch`.
11. **Light computer for API bots.** A shell (`curl`, `jq`) and JS scripts in Dynamic Workers, a virtual filesystem in the DO, `shell_job` for long runs, and scripts that pause on a card before calling an app. API bots then work without waking the sandbox. Already listed in phase 5. Where: new `@kriyabot/computer`, BotAgent.
12. **Async delegation.** `delegate_task` returns a `taskId` at once and the answer arrives later as a message, in place of `message_bot` waiting for the reply. Where: BotAgent `message_bot`, `@kriyabot/tools/delegation`.
13. **Pipelines.** A fixed chain of up to 10 steps (bot, approval, bot …), optionally on a cron schedule, with its own page and run history. Rooms and `message_bot` cover ad-hoc hand-offs, not repeatable workflows. Where: new `@kriyabot/pipelines`, UserHub.
14. **Hand-off in rooms.** Grok's group chats let 2–6 bots pass ownership of a task without the user relaying. Our rooms answer in a fixed order. Add "hand to @bot", and let the owner of the task finish it. Where: `@kriyabot/rooms`, RoomAgent.
15. **Spend from AI Gateway logs.** Read each call's priced cost back from the gateway logs, by bot and day, split into chat and background. Check it against `usage_daily.cost_micros`. Where: new `@kriyabot/engines/spend`, UserHub.
16. **Approval rules with conditions.** Grok's "Auto Review": allow under conditions such as a recipient domain, an amount or a repo, beside our one mode per action class. Where: `@kriyabot/rules/decide`, `rules` table.
17. **Webhook presets.** Event triggers for common services (GitHub, Linear, Stripe) with their signature headers filled in, so routines can start on events, not only on a schedule. Where: `@kriyabot/triggers`, webhooks card.
18. **More connectors.** A Composio or Executor entry in the MCP directory for apps without an official server. Grok ships Gmail, Calendar, Drive, Outlook, Teams and Salesforce built in. Where: `@kriyabot/tools/mcp-directory`.
19. **Bot-built apps.** `save_app` builds a small site backed by data collections (`app_data_put` / `list` / `delete`), with a share link and server code that can call the bot's tools. Edits by visitors wake the bot. A smaller first step: read-only share links for `render_html` views, with their data updatable without a rebuild. Where: new `@kriyabot/apps`, an `AppLive` DO.
20. **One-click self-host.** An installer Worker: the user signs in with Cloudflare OAuth and it sets up AI Gateway and Access, uploads the Worker and publishes it. Steps resume after a failure, and re-running updates in place. Listed in §14 as "Self-host". Where: new `apps/installer`.
21. **One operations registry.** Define each management operation once (zod input, access level `read` / `act` / `manage`, effect) and expose it as a bot tool (Karta), an MCP tool (`/mcp`) and a browser call. Add a ceiling rule (a caller cannot grant more than it has), typed failures and `clientRequestId` replays. Source: Coworkers `docs/mcp-plan.md`. Where: `@kriyabot/karta`, `/mcp`, UserHub callables.
22. **Real use-case runs.** Keep a `docs/use-cases.md` of bots run end to end on real tasks, each result checked against the source, and re-run it after big changes. Coworkers found its bot-to-bot file bug this way. Where: `docs/`.

## From the T3 checkpoint port (2026-11-11)

Parts of the unmerged T3 checkpoint (`4db9d73`) left out when memory history, history search, quiet hours, commitment checks and the ACP mode fix were rebuilt on main.

34. **Per-commitment quiet hours.** Snooze is done. Left: a commitment's own quiet hours on top of the global ones. Where: `Commitment`, `@kriyabot/notify/outbox-policy` `deliveryTiming`.
35. **Commitment reassignment and scope editing.** Move a commitment to another bot (superseding its running check) and edit its title and condition. Needed when the responsible bot is deleted: its checks fail until then. Where: `@kriyabot/commitments/check-store`, `setCommitmentChecks` or a new edit command.
36. **Semantic notification dedupe.** A producer-supplied identity (provider, account, resource, event) so the same outside event from two sources pushes once. Nothing produces such identities yet. Where: `PushNotice`, `enqueueNotice`.

## From OpenBot (reviewed 2026-11-11)

Ideas from `nightly-labs/openbot`, an Electron app that drives the same vendor CLIs. Paths in brackets are OpenBot's, for reference when an entry is picked up. Several entries extend older ones (named in each); do them together.

38. **Native mid-turn steer.** Our Steer stops the turn and runs the queued message next. OpenBot injects it into the running turn: Claude through another user message on the SDK's streaming input, Codex through `turn/steer { expectedTurnId, clientUserMessageId }`. ACP has no standard steer, so it falls back to queue-and-stop; a failed steer restores the message to the queue. Add a steer capability per engine profile and keep stop-and-rerun as the fallback. [`agent/queue-controls.ts` `steer`, `claude-client.ts`] Where: `@kriyabot/engines`, BotAgent `steer`.
39. **Crash reconciliation by delivery id.** Send the message's `client_id` with every CLI turn, and after a sandbox or runner restart read the CLI session's history to tell whether that turn actually ran before re-running or failing it, so no work runs twice. [`agent/boot-recovery.ts` `#reconcileOrphanedDelivery`] Where: Sandbox DO, RunnerHub, `@kriyabot/engines/acp-client`.
40. **Async delegation with automatic result relay.** Extends 16 and 17. `message_bot` returns at once; when the recipient's turn ends, its final text goes back to the sender as an answer (`expectsReply: false`). Skip the relay when the bot already replied, passed the work on, or the reply chain's first sender is the answering bot. A failed delivery sends a synthetic "Status: blocked … Unblock: …" answer so the requester never waits forever. A request sent to several bots holds their answers until every copy ends, then starts one turn with all of them (fan-in). Answers follow a Status / Result / Evidence format and are never a bare acknowledgement. [`agent/turn-lifecycle.ts` `#relayAgentResult`, `mailbox-store.ts` `#isHeldReply`, `agent/delivery-content.ts`] Where: BotAgent `message_bot`, `@kriyabot/tools/delegation`.
41. **Room task tree.** Extends 19. Each room request becomes a task with an owner, a revision, dependencies and a parent. `room_assign` makes a child task while the parent waits and later combines the results; `room_transfer` changes the owner and bumps the revision, so a stale assignment cannot complete a corrected request. At most 8 assignments per root task: past that the whole tree pauses until the user picks Continue or Reassign, which replaces `MAX_BOT_TURNS` as the loop breaker. At most 2 active assignments per room. Controls: Stop (pauses the subtree), Resume, Reassign (also requeues paused descendants), Cancel (only stopped or failed), Archive and Restore; Stop and Archive skip the room's command queue. [`channel-service.ts`, `channel-schema.ts`] Where: `@kriyabot/rooms`, RoomAgent.
42. **Rule-first room routing.** Before any model decides who answers: an explicit recipient, a leading `@A @B` or `@everyone`, a reply to a message with a task, a follow-up phrase (`also`, `instead`, `continue`, …) for the only open task, a room with one member. Only then a tool-less JSON call to a lead bot picks, and it posts a visible routing receipt. Without a lead the request waits until one is set. [`channel-service.ts` `#recipients`] Where: `@kriyabot/rooms`.
43. **Background memory review.** Every 10, 20, then 40 turns (or after idle), a tool-less call on the background model (11) returns add / update / forget JSON for memory, applied with the same checks as a bot write; it never touches what the user wrote. It may also draft a skill (via `skill_save`'s card). [`agent/memory-review.ts`] Where: BotAgent, `@kriyabot/tools`.
44. **Hash-locked skill installs.** Extends 25. Record a sha256 per installed file; derive installed / modified / needs-repair / update-available from it. Install, update and remove refuse a skill the user modified unless forced. Library revisions are immutable and `skill_save` on an existing skill needs the expected revision. [`skill-marketplace-service.ts`, `local-skill-library.ts`] Where: `@kriyabot/skills`, UserHub.
45. **Webhook replay window and filters.** Extends 26. Sign `timestamp.deliveryId.body` and refuse timestamps more than 5 minutes off; keep delivery-id receipts 7 days for dedupe. Optional `eventType` and JSON-Pointer equality filters decide which deliveries run; ignored ones are logged with the reason. [`webhook-trigger.ts`] Where: `@kriyabot/triggers/webhooks`.
46. **More routine options.** Monthly and one-off schedules, missed runs, the usage-limit choice and `routine_report_failure` are done. Left: custom cron schedules. Mint and store a run's client id before its turn starts so crash repair lands on the same message. [`ipc-routines.ts`, `agent/routine-scheduler.ts`] Where: `@kriyabot/routines`.
47. **Browser tool robustness.** Repair Playwright/Puppeteer-style arguments (OpenBot's replay of failed calls went from 79 to 140 of 173 accepted); detect bot checks and report them; reject cookie banners; wait for skeleton placeholders to settle; add `fill_fields`, `select_option`, `wait_for`; optionally `run_script` in a QuickJS sandbox (200 steps, 120 s). [`browser-tool-input.ts`, `browser-challenge.ts`, `browser-consent.ts`, `browser-settle.ts`, `browser-script.ts`] Where: `@kriyabot/browser`.
48. **Chat platform bridges.** Slack, Discord and Telegram through one seam: an adapter for sending (post, edit, react, upload) and a transport for receiving, one Durable Object per linked workspace. A new conversation goes to an orchestrator bot that answers or delegates, with the teammate's answer returned to the same thread. Inbound text is framed as untrusted; only the person who started a turn can press its Stop or approval buttons; a bot may answer `NO_REPLY`. [`src/backend/messaging/messaging-types.ts`, `slack/slack-orchestrator.ts`] Where: new `@kriyabot/messaging`, a `MessagingLink` DO.

## Installed app feel (2026-11-11)

Touch feel, scrolling, the phone tab bar, safe areas and the icon badge are done (`docs/architecture.md`, Installable app). Left:

52. **Screen transitions.** View Transitions on route changes: slide in when opening a chat or room, slide back on return, crossfade between tabs; off under reduced motion. Where: router `defaultViewTransition`, `app/layout`.
53. **Edge swipe back.** The installed iOS app has no back button: a swipe from the left edge goes back, with the page following the finger. Where: `app/layout`, a shared gesture hook.
54. **Swipe and long-press actions.** Swipe an Inbox row for snooze or done; long-press a chat for rename and delete; long-press a message to copy or quote. Where: `pages/inbox`, `pages/chat`.
55. **Pull to refresh.** The page bounce is off, so lists get their own pull to refresh (Inbox, chats list). Where: shared hook, `pages/inbox`.
56. **Haptics.** A short vibration on Allow, Deny and send (`navigator.vibrate`, Android; iOS web has none). Where: `entities/timeline`, composer.
57. **Instant start and offline.** The service worker caches the app shell and static assets; the app starts on a skeleton instead of a blank screen and shows an offline screen with retry. Where: `public/sw.js`, root route.
58. **iOS launch splash.** `apple-touch-startup-image` per device size, drawn from the Sidekick on the app background. Where: `public`, root head.
59. **Installed-only polish.** In standalone mode, hide browser-only bits (Install app is already hidden) and fold the phone's top bar into each page's own header. Where: `app/layout`.

## Local-dev caveats (not code)

- Colima now runs x86 images through Rosetta (`colima start --vz-rosetta`, Rosetta 2 installed 2026-11-06). Before that, QEMU lacked AVX and Codex's code-mode host was killed (`SIGKILL`).
