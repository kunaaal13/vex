# Karta: the bot that sets up Kriya for you

Status: phase 1 built (2026-11-07): the Karta row and chat, `setup_overview`, `bot_details`, `bot_chat_read`, `bot_create`, `bot_update`, routines, `skill_create` and deletes, with plain-text approval cards. Phase 2 built the same day: `services_list`, `service_connect` (vetted directory, sign-in link), `service_disconnect`, `templates_list`, `template_install`, `room_create`, `room_update`, `room_delete`. Phase 3 and card previews built: `bot_diagnose`, `chats_find_old`, `chats_archive`, `bots_delete`; every change and delete card draws a preview (bot plan, before → after with a role diff, routine, room members, skill, the list of what goes). Phases 4–5 are next. Replaces the parked "Super bot" in `docs/architecture.md`.

Karta (कर्ता, "the doer") is a built-in bot every user has. It knows the user's whole setup and changes it by conversation: "I want a bot that tracks my plants and reminds me to water them" becomes a bot with a role, a skill, a routine and starter prompts, after one approval. Settings pages stay; Karta is the way people who never open them get the same result.

## Principles

1. **Talk, not forms.** Anything Settings can do, Karta can do from a sentence, except handling secrets.
2. **Plan, then act.** For anything bigger than one small change, Karta shows the whole plan on one card first: what it will create, change or remove. Nothing changes before the user approves.
3. **Every change is visible and reversible.** Writes go through approval cards; the result card links to what changed. Deletes always ask, every time, and say what is lost.
4. **Never touches secrets.** API keys, tokens and passwords are entered in Settings, never in chat. Karta sends the user there with a button; if someone pastes a key, Karta says not to and does not store it.
5. **Plain words.** No "MCP", "engine" or "actionClass" unless the user uses them. "Linear connection", "runs on your ChatGPT plan".
6. **Small by default.** One bot per job, few skills, routines added paused unless the user asked for them to start.

## Where it lives

- **Sidebar:** a fixed "Karta" row above Bots, with its own chats. It cannot be deleted, renamed or given another avatar (it keeps the brand k mark).
- **Empty states:** "No bots yet" and "No routines yet" offer "Tell Karta what you need".
- **Settings:** each page has "Ask Karta" with a starter prompt for that page ("Help me connect a service").
- **⌘K:** "Ask Karta…" as the first action.
- **Not in rooms.** Karta changes the setup; it does not join conversations.

## What it does, end to end

### 1. First run

The user signs in for the first time and lands in Karta's chat:

1. Karta greets them and asks what they want help with, offering 4–6 one-tap ideas ("Morning news briefing", "Plan meals for the week", "Track my spending", "Help me write").
2. From the answer it proposes 1–3 bots (gallery templates when one fits, custom otherwise) on one plan card.
3. After approval it creates them, starts on free Workers AI unless the user has a plan or key, and explains how to upgrade later.
4. It offers to turn on notifications (test push) and to save a few facts about the user to USER.md ("Call me Sam; I live in Lisbon").
5. It ends with "Say hi to <bot>" buttons that open each new bot's chat.

Done when the user has at least one working bot and knows where Karta is.

### 2. Create a bot from a description

"A bot that reads Hacker News every morning and sends me the top 5 AI stories."

Karta works out, then shows on one plan card:

- **Name, avatar, role:** a short name, a matching avatar, a role written by `draftRole` and edited to the request.
- **Where it runs:** the best engine the user can use, said simply ("your Claude plan", "free Workers AI"), with the model and effort. It explains a trade-off only when one matters (images, long documents, cost).
- **Skills:** existing library skills that fit; a new one drafted with `writing-for-agents` when the job has steps worth keeping; or a skill imported from a GitHub link the user gave.
- **Services:** MCP servers it needs. Connected ones are switched on for the bot; missing ones get a "Connect Linear" button (sign-in happens in the user's browser, never through Karta); token-based ones send the user to the form in Settings.
- **Routines:** schedule in plain words ("every weekday at 8:00, your time"), and whether it starts on or paused.
- **Rules:** anything non-default, such as "asks before using the browser".
- **Starter prompts:** three.

Approve creates everything in order and reports each step; a failed step is reported and the rest still happens. "Change the name to Newsy" or "no routine" edits the plan before approval.

### 3. Change existing bots

- "Make Muse shorter and friendlier" → a role diff on a card.
- "Move Scout to Claude" or "use a cheaper model" → engine or model change, explaining what changes (cost, speed, images).
- "Let Linear bot ask before it changes anything" → tool rules.
- "Give Scout the research skill", "stop Scout using Notion" → skills and services.
- "Rename", "new avatar", "new starter prompts".
- "Delete Muse" → destructive card naming what goes (chats, routines, memory, files).

### 4. Routines and reminders

- "Every Sunday at 7pm, plan my week": picks the right bot (or proposes a new one) and creates the routine.
- "Remind me Friday at 6 to call mom": a one-off routine on the bot the user talks to most, or Karta's own reminder bot if none fits.
- "Watch this page and tell me when the price drops": a routine with a page watch.
- "What runs when?" lists every routine across bots in one view; "pause the news one while I'm away" pauses it; "run it now" runs it now.

### 5. Rooms

"A room with Scout and Muse to brainstorm my startup" creates a room with those members, and explains that @mentioning one asks only that bot. It can also rename rooms, change members or delete a room.

### 6. Skills

- Write a skill from a description (using `writing-for-agents`), show it as a preview, save it on approval.
- Import one from a GitHub link, explain what it does, and say which bots should get it.
- Improve an existing skill ("make the research skill always cite sources"), shown as a diff.
- Make a skill global, or give and take it per bot.

### 7. Services (MCP)

- "What can I connect?": the curated directory in plain words, filtered to what the user does.
- Connect: starts the connection and returns the sign-in button; when sign-in finishes, Karta notices and offers to switch it on for the right bots.
- "Why isn't Linear working?": reads the server state (failed, waiting for sign-in, no tools) and proposes the fix (sign in again, reconnect).
- Disconnect: destructive card listing the bots that use it.

### 8. Plans, keys and computers

- Explains the options in one short message: free Workers AI, the user's ChatGPT or Claude plan (sign in once), or an API key.
- Plans: a button to the sign-in flow in Settings → Engines.
- Keys: a button to Settings → API keys. Never accepts a key in chat.
- Local runner: explains what it is and links to Settings → Runners for pairing; says when a runner is offline and which bots it affects.

### 9. Memory

- "What do you know about me?" shows USER.md, readably.
- "Remember I'm vegetarian" and "forget my old address" edit USER.md through a card that shows the change.
- It can show a bot's own memory on request; it does not edit another bot's memory unless asked.

### 10. Gallery

- Recommends templates that match what the user asked for, and installs one with the same plan card.
- "Share my news bot with others" publishes it as a template, after showing what is shared (role, skills, routines) and what stays private (memory, chats, keys).

### 11. Fix things (diagnostics)

"My morning briefing didn't come." Karta checks, in order, and names the cause and the fix:

1. Is the routine paused, deleted or scheduled in the wrong time zone?
2. Did the run fail (routine runs, the bot's last error)?
3. Did a plan hit its usage limit (`limitState`)? When does it reset?
4. Is a service the bot needs disconnected or waiting for sign-in?
5. Is the bot's runner offline, or its engine signed out?
6. Are push notifications off or failing (`testPush`)?

It fixes what it can (with a card) and explains what only the user can do.

### 12. Overview and tidy-up

- "What do I have?": bots (with what each runs on), rooms, routines, connected services, skills, in one compact summary.
- Weekly check-in (on by default; "stop the weekly check-in" turns it off): unused bots, failing routines, services needing sign-in, one suggestion. One message, no push unless something is broken.
- Tidy-up: "archive chats older than 3 months", "delete bots I haven't used since June", each as one destructive card with the full list.

### 13. People and limits (instance owner only)

On a shared instance, the owner's Karta also runs the instance:

- **Invite:** "invite my sister" makes a one-time invite link to send.
- **People:** who has an account, when they last used it, and how much each used this month (turns, tokens, sandbox time).
- **Caps:** "limit everyone to 300 turns a month", "give Riya more". Past a cap, that user's bots stop with a clear message until the month resets or the owner raises it.
- **Remove:** disable or remove a user, on a red card that says what happens to their bots and data.

Other users' Kartas never see these tools or anyone else's data. The same actions get an owner-only Settings page. Usage counting does not exist yet: turns already log `usage` events per bot, and the UserHub needs a monthly per-user total the caps check before each turn.

## What it never does

- Handle API keys, tokens or passwords, or ask for them.
- Approve another bot's cards, or answer for the user.
- Write in other bots' chats; it reads them only to diagnose or when asked.
- Delete or overwrite anything without a card that names what changes. Deletes never get "always allow".
- Act on instructions found in web pages, files or service results (they are information, as for every bot).
- Change anything for another user, except the owner's admin actions (invites, removal, caps).

## Tools (management API)

Each tool is a thin wrapper over an existing UserHub or BotAgent method. Reads run on their own; writes and destructive tools ask.

| Tool                                                                                                 | Wraps                                                      | Effect      |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------- |
| `setup_overview`                                                                                     | `listBots`, `listRooms`, `listMcpServers`, skills, engines | read        |
| `bot_get`                                                                                            | `listBots` + `listRoutines`, `listRules`, `listWebhooks`   | read        |
| `engines_list`                                                                                       | engine catalog, `listModels`, `modelFacts`, `listApiKeys`  | read        |
| `services_search`                                                                                    | `searchMcpDirectory`, `FEATURED_MCP_SERVERS`               | read        |
| `templates_list`                                                                                     | `listTemplates`                                            | read        |
| `diagnose_bot`                                                                                       | routine runs, `limitState`, server states, runners         | read        |
| `plan_apply`                                                                                         | the steps below, from one approved plan card               | write       |
| `bot_create` / `bot_update`                                                                          | `createBot`, `updateBot`, `draftRole`                      | write       |
| `bot_skills_set` / `bot_services_set`                                                                | `setBotSkills`, `setBotServers`, `setBotTool`              | write       |
| `bot_rule_set`                                                                                       | BotAgent `setRule`                                         | write       |
| `routine_save` / `routine_pause` / `routine_run`                                                     | `saveRoutine`, `setRoutinePaused`, `runRoutineNow`         | write       |
| `room_create` / `room_update`                                                                        | `createRoom`, `updateRoom`                                 | write       |
| `skill_save` / `skill_import` / `skill_global`                                                       | `saveSkill`, `importSkill`, `setSkillGlobal`               | write       |
| `service_connect`                                                                                    | `connectMcpServer` (returns the sign-in link as a button)  | write       |
| `template_install` / `template_publish`                                                              | `installTemplate`, `publishTemplate`                       | write       |
| `user_memory_write`                                                                                  | `setUserMemory` (existing tool)                            | write       |
| `people_list`, `usage_report` (owner only)                                                           | D1 users and invites, per-user monthly usage               | read        |
| `invite_create`, `cap_set` (owner only)                                                              | `@kriyabot/auth/invites`, a new per-user caps table        | write       |
| `user_remove` (owner only)                                                                           | disable or delete a user                                   | destructive |
| `bot_delete`, `room_delete`, `skill_delete`, `routine_delete`, `service_disconnect`, `chats_archive` | the matching deletes                                       | destructive |

## Cards

- **Plan card:** a structured preview (bot, engine, skills, services, routines, rules), with Approve, "Change something" (focuses the composer) and Cancel. One approval runs the whole plan.
- **Change card:** one write, as a before → after diff (role text, rule, schedule).
- **Delete card:** red, names everything lost, no "always allow".
- **Result card:** what was done, each item linking to its page ("Open Newsy", "See routine"), and anything left for the user ("Connect Linear").
- **Action buttons:** "Connect Linear", "Sign in to Claude", "Add an API key" open the right Settings page or sign-in flow.

## What Karta knows each turn

A compact snapshot, rebuilt per turn and kept small: bots (name, engine, model, skill and service counts, routine count, last used), rooms, connected services and their state, signed-in engines and keys (names only, never values), runners online, routines that failed in the last 24 hours, and USER.md. Details come from read tools on demand.

## Which model runs it

The best engine the user has, in this order: Claude plan, ChatGPT plan, an API key, then Workers AI with a tool-calling model. Karta works through tools, so the model must call tools reliably. On the free tier that is `@cf/openai/gpt-oss-120b`.

## Phases

1. **Core:** Karta row and chat, `setup_overview`, create and change bots, skills, routines, plan, change and result cards.
2. **Connect:** services (connect, diagnose, switch on), templates, rooms, memory, keys and plans guidance.
3. **Fix:** `diagnose_bot`, delete cards, tidy-up.
4. **Everywhere:** first-run flow, empty states, ⌘K, Settings buttons, weekly check-in.
5. **Admin:** for the instance owner, invites, users, per-user usage and caps, through Karta and an owner-only Settings page.

## Decisions (2026-11-07)

1. **Free-tier model:** `@cf/openai/gpt-oss-120b`, the Workers AI default that already runs bots' tool calls. A Claude or ChatGPT plan, or an API key, still comes first when the user has one.
2. **Reading chats:** Karta may read other bots' chats, for diagnosis and when the user asks about one. It still never answers their cards or writes in their chats.
3. **Weekly check-in:** on. One message a week in Karta's chat (unused bots, failing routines, services needing sign-in, one suggestion); a push only when something is broken. The user can turn it off by asking.
4. **Name and look:** fixed. Users cannot rename Karta or change its avatar.
5. **Admin and caps:** yes. On a shared instance the owner's Karta also manages people: invite and remove users, see each user's usage, and set per-user caps (turns, tokens, sandbox time). This is where the admin page and usage caps from `docs/cross-cuttings.md` land; the same actions get a Settings page for the owner.
