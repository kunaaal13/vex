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

## From Coworkers and Grok Bot (reviewed 2026-11-11)

Features `fayazara/coworkers` and xAI's Grok Bot have that Kriyabot lacks. Some are bigger than a usual cross-cutting; split one out into `docs/architecture.md` when it is picked up. Done already: browser takeover, teach by demo and saved sign-ins (§7 Browser), and Desk cards (§7 Desk). Email is entry 2.

9. **Desk feedback loop.** Useful / Not useful (with a reason) on each card, snooze and dismiss. The last ~15 verdicts go into check-in and routine prompts. After 5 "not useful", a short tune turn writes rules into memory and posts an "I learned…" card with Undo (restores the memory revision). A per-bot useful rate in settings. Also a fallback card from a background reply that posted none. Builds on Desk cards (§7 Desk).
10. **No-repeat tools for background work.** `mark_reported` / `was_reported`, so a routine never reports the same finding twice; their last entries go into routine and check-in prompts. Also the bot's own open items (`track_item` / `update_item` / `resolve_item`), separate from user-facing commitments. Where: BotAgent tables, `@kriyabot/tools`, `@kriyabot/routines`.
11. **Cheaper model for background turns.** A per-user or per-bot background model for routines, check-ins and webhook turns (Coworkers' `BACKGROUND_MODEL`). Where: `bots` row or hub config, `runTurn`.
12. **Turn time budget.** On a turn the user watches: a note to post an update after 60 s, "wrap up and report" at 3 min, tools off for the step at 5 min. Pure, beside `loopGuard`. Where: `@kriyabot/tools/loop-guard`, API turn loop.
13. **Command and script watches.** A routine's watch can be a shell command or a saved script, not only a URL hash, so a quiet run costs no model call. Needs a place to run it: 14, or the sandbox for CLI bots. Where: `@kriyabot/routines/watch`.
14. **Light computer for API bots.** A shell (`curl`, `jq`) and JS scripts in Dynamic Workers, a virtual filesystem in the DO, `shell_job` for long runs, and scripts that pause on a card before calling an app. API bots then work without waking the sandbox. Already listed in phase 5. Where: new `@kriyabot/computer`, BotAgent.
15. **Built-in "check these URLs" tool.** Fetches many URLs in parallel and returns each status and final URL. Coworkers' link-check bot nearly hit its 60 s limit doing this with a shell loop. Where: `@kriyabot/tools/web-fetch`.
16. **Async delegation.** `delegate_task` returns a `taskId` at once and the answer arrives later as a message, in place of `message_bot` waiting for the reply. Where: BotAgent `message_bot`, `@kriyabot/tools/delegation`.
17. **Files between bots.** `message_bot` takes `files` (up to 10, 5 MB in total), copied into the recipient's `inbox/bots/<sender>/`. The prompt tells bots never to pass a workspace path to another bot. Where: `message_bot`, `@kriyabot/attachments`.
18. **Pipelines.** A fixed chain of up to 10 steps (bot, approval, bot …), optionally on a cron schedule, with its own page and run history. Rooms and `message_bot` cover ad-hoc hand-offs, not repeatable workflows. Where: new `@kriyabot/pipelines`, UserHub.
19. **Hand-off in rooms.** Grok's group chats let 2–6 bots pass ownership of a task without the user relaying. Our rooms answer in a fixed order. Add "hand to @bot", and let the owner of the task finish it. Where: `@kriyabot/rooms`, RoomAgent.
20. **Chat history tools.** `search_history` / `read_history`, so a bot can find and read its own past chats. Where: `@kriyabot/chat/event-store`, BotAgent tools.
21. **Spend from AI Gateway logs.** Read each call's priced cost back from the gateway logs, by bot and day, split into chat and background. Check it against `usage_daily.cost_micros`. Where: new `@kriyabot/engines/spend`, UserHub.
22. **Approval rules with conditions.** Grok's "Auto Review": allow under conditions such as a recipient domain, an amount or a repo, beside our one mode per action class. Where: `@kriyabot/rules/decide`, `rules` table.
23. **Suggest "always allow".** After the user approves the same tool N times, the card offers to make it "allow". Source: Coworkers desk plan. Where: approval card, `rules`.
24. **Offer "save as skill" after a good run.** After a turn the user liked, suggest saving its steps as a skill with steps, decision rules, output and approval points. `skill_save` exists, but nothing in the UI offers it. Where: chat timeline, `skill_save`.
25. **Safer skill installs.** Accept `npx skills add owner/repo`, GitHub tree URLs and `/.well-known/agent-skills/index.json`. Pin each install to the commit the user reviewed and check the published digest. Never run a skill's scripts, and skip binary files. Where: `@kriyabot/skills`, UserHub `importSkill`.
26. **Webhook presets.** Event triggers for common services (GitHub, Linear, Stripe) with their signature headers filled in, so routines can start on events, not only on a schedule. Where: `@kriyabot/triggers`, webhooks card.
27. **More connectors.** A Composio or Executor entry in the MCP directory for apps without an official server. Grok ships Gmail, Calendar, Drive, Outlook, Teams and Salesforce built in. Where: `@kriyabot/tools/mcp-directory`.
28. **Noise cap.** At most N background posts per bot per day, beyond quiet hours, with an error to the bot past the cap so it keeps only what matters most. Where: BotAgent push path, routines.
29. **Bot-built apps.** `save_app` builds a small site backed by data collections (`app_data_put` / `list` / `delete`), with a share link and server code that can call the bot's tools. Edits by visitors wake the bot. A smaller first step: read-only share links for `render_html` views, with their data updatable without a rebuild. Where: new `@kriyabot/apps`, an `AppLive` DO.
30. **One-click self-host.** An installer Worker: the user signs in with Cloudflare OAuth and it sets up AI Gateway and Access, uploads the Worker and publishes it. Steps resume after a failure, and re-running updates in place. Listed in §14 as "Self-host". Where: new `apps/installer`.
31. **One operations registry.** Define each management operation once (zod input, access level `read` / `act` / `manage`, effect) and expose it as a bot tool (Karta), an MCP tool (`/mcp`) and a browser call. Add a ceiling rule (a caller cannot grant more than it has), typed failures and `clientRequestId` replays. Source: Coworkers `docs/mcp-plan.md`. Where: `@kriyabot/karta`, `/mcp`, UserHub callables.
32. **Real use-case runs.** Keep a `docs/use-cases.md` of bots run end to end on real tasks, each result checked against the source, and re-run it after big changes. Coworkers found its bot-to-bot file bug this way. Where: `docs/`.
33. **Phone approvals.** Approve or deny from the push notification itself (notification actions), and polish the PWA install. Grok ships an iPhone app. Where: service worker, `@kriyabot/notify`.

## From the T3 checkpoint port (2026-11-11)

Parts of the unmerged T3 checkpoint (`4db9d73`) left out when memory history, history search, quiet hours, commitment checks and the ACP mode fix were rebuilt on main.

34. **Commitment snooze and per-commitment quiet hours.** Hold one commitment's alerts until a time, or on its own quiet hours, on top of the global quiet hours. Where: `Commitment`, `@kriyabot/notify/outbox-policy` `deliveryTiming`.
35. **Ask before resolving.** A per-commitment switch: a check (or the bot) that finds the condition met waits on the user to confirm before it closes. Where: `applyCheckReport`, `changeCommitment`, the detail view.
36. **Commitment reassignment and scope editing.** Move a commitment to another bot (superseding its running check) and edit its title and condition. Needed when the responsible bot is deleted: its checks fail until then. Where: `@kriyabot/commitments/check-store`, `setCommitmentChecks` or a new edit command.
37. **Semantic notification dedupe.** A producer-supplied identity (provider, account, resource, event) so the same outside event from two sources pushes once. Nothing produces such identities yet. Where: `PushNotice`, `enqueueNotice`.

## Local-dev caveats (not code)

- Colima now runs x86 images through Rosetta (`colima start --vz-rosetta`, Rosetta 2 installed 2026-11-06). Before that, QEMU lacked AVX and Codex's code-mode host was killed (`SIGKILL`).
