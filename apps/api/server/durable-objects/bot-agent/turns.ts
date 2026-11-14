import { recentAttachments } from "@kriyabot/attachments/content"
import { loadAttachments } from "@kriyabot/attachments/load"
import { attachmentKey } from "@kriyabot/attachments/store"
import { attachmentCaps } from "@kriyabot/attachments/support"
import { threadFiles, workspaceFiles, workspacePrompt } from "@kriyabot/attachments/workspace"
import { parseBotAgentName } from "@kriyabot/auth/access"
import { roleOf } from "@kriyabot/auth/invites"
import { mintTurnToken, TURN_TOKEN_TTL_MS } from "@kriyabot/auth/turn-token"
import { claimTurn, refusalText } from "@kriyabot/auth/usage"
import { BROWSER_TOOLS } from "@kriyabot/browser/browser-catalog"
import {
  buildContext,
  clockLine,
  isCliCommand,
  withClock,
  memoryNotes,
  toolNotes,
  transcriptForCli,
  withChangedInstructions,
  workSteps,
} from "@kriyabot/chat/context"
import { FALLBACK_CARD_CALL, fallbackCard, fallbackCardNeeded } from "@kriyabot/chat/desk"
import { DESK_POST } from "@kriyabot/chat/desk-tools"
import {
  backfillThreadTitles,
  clientIdOfTurn,
  endTurn,
  interruptOpenTurns,
  openCards,
  openTurnOf,
  personaHashOf,
  resumeCursorOf,
  setPersonaHash,
  setResumeCursor,
  startTurn,
  threadMessages,
  threadToolEvents,
  turnOfClientId,
} from "@kriyabot/chat/event-store"
import { spokenText } from "@kriyabot/chat/second-opinion"
import { tagHint } from "@kriyabot/chat/tags"
import { classifyUserError, isEdgeBlocked, userErrorText } from "@kriyabot/chat/user-errors"
import { COMMITMENT_REPORT, COMMITMENT_TOOLS } from "@kriyabot/commitments/tools"
import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { GATEWAY_HOST } from "@kriyabot/engines/acp-profiles"
import { TURN_ATTACHMENTS } from "@kriyabot/engines/attachment-parts"
import { engineById, type EngineProfile } from "@kriyabot/engines/catalog"
import { deliveryIdOf } from "@kriyabot/engines/delivery"
import type { EngineRequest } from "@kriyabot/engines/engine"
import { modelFacts } from "@kriyabot/engines/model-facts"
import { loadModelsDev } from "@kriyabot/engines/models-dev"
import { runEngine } from "@kriyabot/engines/run-engine"
import { usageLimitIn } from "@kriyabot/engines/usage-limits"
import { KARTA_ROLE } from "@kriyabot/karta/role"
import { setupNote } from "@kriyabot/karta/snapshot"
import { KARTA_ADMIN_TOOLS, KARTA_TOOLS } from "@kriyabot/karta/tools"
import { backgroundNotice, chatNotice, type PushNotice } from "@kriyabot/notify/push-messages"
import { finalReply, turnNoticeNeeded } from "@kriyabot/notify/turn-notice"
import { type LogEvent, MAX_MESSAGE_LENGTH } from "@kriyabot/protocol/event-log"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { RunnerEngine } from "@kriyabot/protocol/runner"
import { ToolDef } from "@kriyabot/protocol/tool-catalog"
import { runTurnFacts } from "@kriyabot/routines/routine-store"
import { ROUTINE_PROPOSE, ROUTINE_REPORT_FAILURE } from "@kriyabot/routines/routine-tools"
import { pushAllowed } from "@kriyabot/routines/run-rules"
import { isQuietReply } from "@kriyabot/routines/watch"
import { errorMessage } from "@kriyabot/shared/errors"
import { isNonEmptyString, isUndefined } from "@kriyabot/shared/guards"
import { toSkillMd } from "@kriyabot/skills/skill-md"
import { skillIndex } from "@kriyabot/skills/skill-prompt"
import { ASK_USER } from "@kriyabot/tools/ask-user"
import {
  BOT_HOPS_MAX,
  BUILTIN_TOOLS,
  FILE_CREATE,
  HISTORY_READ,
  HISTORY_SEARCH,
  messageBotTool,
  RENDER_HTML,
  SKILL_READ,
  SKILL_SAVE,
  USER_MEMORY_WRITE,
} from "@kriyabot/tools/builtin-catalog"
import { GAVE_UP_TEXT, retryText } from "@kriyabot/tools/delegation"
import { discardStaged } from "@kriyabot/tools/memory-stage"
import { NOTIFY_ME } from "@kriyabot/tools/notify-me"
import { PIN_MESSAGE } from "@kriyabot/tools/pin-message"
import { REACT, SHOW, SKILL_SUGGEST, SUGGEST_REPLIES } from "@kriyabot/tools/reply-tools"
import { credentialValues, SecretRedactor } from "@kriyabot/vault/redact"
import { getAgentByName } from "agents"

import { branchNote, compactedOf, compactIfNeeded, nameThread } from "./chats"
import { cliCommandsOf, saveCliCommands } from "./commands"
import { SANDBOX_FILES_KEPT, TIMEZONE_KEY } from "./constants"
import { continueStalled } from "./continuation"
import { deskAllowed, deskPostedIn, postBotCard } from "./desk"
import { edgeBlocked } from "./edge-retry"
import { append, appendEngineEvent, publish, publishThreads } from "./events"
import { CliBridge, cliTurnKey, isRetryable, sha256, withTagHint } from "./helpers"
import type { BotHost } from "./host"
import { kartaSetup } from "./karta"
import { hitLimit, limitOf, publishLimit } from "./limits"
import { takeDeskAllow } from "./mcp"
import { countTurnForReview, promptMemoryOf, settleMemory } from "./memory"
import { drainQueue, watchTurn } from "./queue"
import { recentPushes, routineOfThread } from "./routines"
import { secretValues } from "./secrets"
import { sideChatContext } from "./side-chats"
import { cliPermission, runTool } from "./tools"
import type { BackgroundTurn, BackgroundTurnInput, GuestEngine, TurnTools } from "./types"

/** Turns: starting a background turn, running an API or CLI engine turn, and start-up. */

export function onStart(host: BotHost): void {
  applyMigrations(host.storage, BOT_AGENT_MIGRATIONS)

  // Every bot starts with one thread, so the first message has somewhere to go.
  host.sql`INSERT INTO threads (id, title, created_at)
    SELECT 1, NULL, ${Date.now()} WHERE NOT EXISTS (SELECT 1 FROM threads)`
  backfillThreadTitles(host.storage)

  // A restart ends every running turn, so nothing can still be waiting on these cards.
  for (const card of openCards(host.storage)) {
    append(host, card.thread_id, card.turn_id, {
      type: "answer",
      cardId: card.id,
      decision: "expired",
    })
  }

  const interrupted = interruptOpenTurns(host.storage, Date.now())

  for (const record of interrupted) publish(host, record)

  if (interrupted.length > 0) {
    host.waitUntil(
      stopOrphanedCliTurns(
        host,
        interrupted.map((record) => record.turnId),
      ),
    )
  }

  // Turns cut off by a restart never finished: their memory writes go too.
  discardStaged(host.storage, null)
}

/**
 * A CLI may still be working on a turn a restart cut off, with nobody left to take its events or
 * answer its questions: stop it where it runs, so it does not go on as if a card had been
 * answered. Never throws.
 */
async function stopOrphanedCliTurns(host: BotHost, turnIds: readonly number[]): Promise<void> {
  const owner = parseBotAgentName(host.name)

  if (!owner) return

  const sandbox = host.env.SANDBOX.getByName(owner.userId)
  const runners = host.env.RUNNER_HUB.getByName(owner.userId)

  for (const turnId of turnIds) {
    const key = cliTurnKey(owner.botId, turnId)

    await sandbox.stopTurn(key).catch(() => undefined)
    await runners.stopTurn(key).catch(() => undefined)
  }
}

/**
 * Posts `text` into a chat and answers it as a background turn (asks become blocks, reads run),
 * then tells the user its final message and, when the bot posted no Desk card, posts an fyi card
 * from it. Every trigger (routines, webhooks, check-ins, other bots, email) comes through here.
 * `clientId` makes a repeat a no-op. Returns the turn that ran (the retry's, after a stuck first
 * try) with its reply, or why none ran.
 */
export async function backgroundTurn(
  host: BotHost,
  input: BackgroundTurnInput,
): Promise<BackgroundTurn> {
  const { threadId, clientId } = input

  if (turnOfClientId(host.storage, clientId) !== null) return { status: "duplicate" }

  if (openTurnOf(host.storage, threadId)) return { status: "busy" }

  const turnId = startTurn(host.storage, threadId, Date.now())

  const userMessage: Extract<LogEvent, { type: "user_msg" }> = {
    type: "user_msg",
    text: input.text.slice(0, MAX_MESSAGE_LENGTH),
    clientId,
  }

  if (input.attachments?.length) userMessage.attachments = [...input.attachments]

  append(host, threadId, turnId, userMessage)
  publishThreads(host)

  const stuck = input.watched
    ? await watchTurn(host, threadId, turnId, () =>
        runTurn(host, threadId, turnId, !input.interactive, input.hops ?? 0),
      )
    : (await runTurn(host, threadId, turnId, !input.interactive, input.hops ?? 0), false)

  // Quiet for too long: one more try, then give up and say so to whoever was waiting.
  if (stuck) {
    if (input.clientId.endsWith(":retry")) return { status: "ran", turnId, reply: GAVE_UP_TEXT }

    return backgroundTurn(host, {
      ...input,
      text: retryText(input.text),
      clientId: `${input.clientId}:retry`,
    })
  }

  const messages = threadMessages(host.storage, threadId)

  const reply = messages
    .flatMap((message) =>
      message.turnId === turnId && message.role === "assistant" ? [message.text] : [],
    )
    .join("\n\n")

  await settleBackgroundTurn(host, input, turnId, reply, finalReply(messages, turnId))

  return { status: "ran", turnId, reply }
}

/**
 * After a background turn: one notice with its final message unless it was silent by design, is
 * waiting on other bots or is past the daily cap; and an fyi Desk card when the bot posted none.
 * Whether the user is looking at that chat is the app's call when the notice arrives.
 */
async function settleBackgroundTurn(
  host: BotHost,
  input: BackgroundTurnInput,
  turnId: number,
  reply: string,
  final: string,
): Promise<void> {
  const { threadId, label } = input
  const facts = runTurnFacts(host.storage, turnId)
  const failed = facts.failed || facts.reportedFailure !== null
  const silent = input.notify === false || input.quiet?.(reply) === true || isQuietReply(reply)
  const waiting = delegationsOut(host, turnId)
  const interactive = input.interactive === true

  // A relay into the user's own chat answers them, so it is not held to the background cap.
  const capped = !interactive && !pushAllowed(recentPushes(host))

  // A failed routine run is told by the needs-you card its routine posts instead.
  const reported = failed && input.reportsFailure === true

  if (turnNoticeNeeded({ waiting, silent: silent || reported, capped })) {
    if (!interactive) host.sql`INSERT INTO background_pushes (at) VALUES (${Date.now()})`

    await tellUser(host, (bot) => backgroundNotice(bot, { label, threadId, turnId }, final))
  }

  const cardNeeded = fallbackCardNeeded({
    ok: !failed,
    silent,
    reply: final,
    posted: deskPostedIn(host, turnId),
    waiting,
    interactive,
    deskAllowed: deskAllowed(host),
  })

  if (cardNeeded) {
    await postBotCard(host, {
      threadId,
      turnId,
      callId: FALLBACK_CARD_CALL,
      card: fallbackCard(routineNameOf(host, threadId) ?? label, final),
    })
  }
}

/**
 * The user's own chat turn (their message, a queued one, carrying on after a limit), then one
 * notice with its final message. The app shows it only when that chat is not in front.
 */
export async function chatTurn(host: BotHost, threadId: number, turnId: number): Promise<void> {
  await runTurn(host, threadId, turnId)

  if (!turnNoticeNeeded({ waiting: delegationsOut(host, turnId), silent: false, capped: false })) {
    return
  }

  // Stopped before the work was done: carried on by itself, and that turn tells the user.
  if (await continueStalled(host, threadId, turnId)) return

  const failed = runTurnFacts(host.storage, turnId).failed
  const final = finalReply(threadMessages(host.storage, threadId), turnId)

  await tellUser(host, (bot) => chatNotice(bot, { threadId, turnId, failed }, final))
}

/** Whether tasks this turn handed other bots are still out (their answers start the next turn). */
function delegationsOut(host: BotHost, turnId: number): boolean {
  const [row] = host.sql<{ out: number }>`SELECT EXISTS (
      SELECT 1 FROM delegations WHERE turn_id = ${turnId} AND relayed_at IS NULL) AS out`

  return row?.out === 1
}

/** The name of the routine whose chat this is, for a card's title. */
function routineNameOf(host: BotHost, threadId: number): string | null {
  const [row] = host.sql<{ name: string }>`SELECT name FROM routines WHERE thread_id = ${threadId}`

  return row?.name ?? null
}

/** Sends this bot's notice through the user's hub (quiet hours and delivery there). Never throws. */
async function tellUser(
  host: BotHost,
  notice: (bot: { id: number; name: string }) => PushNotice,
): Promise<void> {
  const owner = parseBotAgentName(host.name)

  if (!owner) return

  const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
  const bot = await hub.getBot(owner.botId)

  if (!bot) return

  await hub.notify(notice(bot)).catch(() => undefined)
}

/** Tools a guest giving a second opinion keeps: reads, without the ones that talk to the user. */
const GUEST_HIDDEN = new Set([
  ASK_USER.name,
  NOTIFY_ME.name,
  SHOW.name,
  SUGGEST_REPLIES.name,
  SKILL_SUGGEST.name,
  REACT.name,
])

function guestTools(offered: readonly ToolDef[]): ToolDef[] {
  return offered.filter((def) => def.effect === "read" && !GUEST_HIDDEN.has(def.name))
}

/**
 * The bot as this turn runs it: a guest turn on the engine and model it was asked to use (or its
 * own chat model), a background turn on the bot's background model when it has one.
 */
function turnBot(bot: Bot, background: boolean, guest: GuestEngine | undefined): Bot {
  if (guest) {
    // A local runner serves the bot's own engine; another engine runs in the sandbox.
    const runnerId = guest.engineId === bot.engineId ? bot.runnerId : null

    return { ...bot, engineId: guest.engineId, model: guest.model, runnerId }
  }

  if (!isUndefined(guest) || !background || !bot.backgroundModel) return bot

  return { ...bot, model: bot.backgroundModel }
}

/** One turn on a subscription CLI (Codex) in the user's sandbox, over ACP. */
export async function runCliTurn(
  host: BotHost,
  turn: TurnTools,
  bot: Bot,
  profile: EngineProfile,
): Promise<void> {
  const hub = await getAgentByName(host.env.USER_HUB, turn.userId)

  const history = threadMessages(host.storage, turn.threadId)
  const asked = history.findLast((m) => m.role === "user")

  if (!asked || (!asked.text && !asked.attachments?.length)) {
    throw new Error("Nothing to answer in this thread")
  }

  // The message's files go into the bot's folder before the turn; the prompt lists their paths.
  const files = workspaceFiles(asked.firstSeq, asked.attachments ?? [])

  const hint = tagHint(asked.text, {
    skills: (await hub.skillsForBot(turn.botId)).map((skill) => skill.name),
    servers: await hub.serverNamesForBot(turn.botId),
  })

  const clock = clockLine(new Date(), (await host.storage.get<string>(TIMEZONE_KEY)) ?? null)
  const offered = await cliCommandsOf(host)

  // One of the CLI's own commands goes alone: anything after it would become its arguments.
  const command =
    offered?.engineId === profile.id &&
    !files.length &&
    !asked.speaker &&
    isCliCommand(
      asked.text,
      offered.commands.map((entry) => entry.name),
    )

  const side = sideChatContext(host, turn.threadId, turn.turnId)

  const text = command
    ? asked.text.trim()
    : withClock(
        [workspacePrompt(spokenText(asked), files), hint, side.fresh, turn.setupNote]
          .filter(Boolean)
          .join("\n\n"),
        clock,
      )

  // Kriyabot's own tools (memory, web_fetch, the user's MCP servers) reach the CLI through
  // /gw/mcp, authorised for this turn only.
  const token = await mintTurnToken(host.env.GATEWAY_SECRET, {
    userId: turn.userId,
    botId: turn.botId,
    threadId: turn.threadId,
    turnId: turn.turnId,
    exp: Date.now() + TURN_TOKEN_TTL_MS,
  })

  const engine = { id: profile.id, label: profile.label.split(" (")[0] ?? profile.label }

  const bridge = new CliBridge(
    (event) => {
      if (event.type === "commands") {
        host.waitUntil(saveCliCommands(host, engine, event.commands))

        return
      }

      appendEngineEvent(host, turn.threadId, turn.turnId, event)
    },
    (ask) => cliPermission(host, turn, ask),
  )

  const persona = [
    `You are ${bot.name}.`,
    bot.role,
    memoryNotes(promptMemoryOf(host), (await hub.getUserMemory()).body),
  ]
    .filter(Boolean)
    .join("\n\n")

  const personaHash = await sha256(persona)
  const resumeCursor = resumeCursorOf(host.storage, turn.threadId)

  // A resumed session keeps the instructions it began with: restate them when they changed.
  const stale = resumeCursor !== null && personaHashOf(host.storage, turn.threadId) !== personaHash

  const runnerEngine = RunnerEngine.safeParse(profile.id)
  const onRunner = Boolean(bot.runnerId && runnerEngine.success)

  // A guest giving a second opinion runs in the CLI's read-only mode where it has one.
  const guestMode = host.state.guestTurns.has(turn.threadId) ? profile.readOnlyAcpMode : undefined

  const shared = {
    skills: [...turn.skills.values()].map((skill) => ({
      name: skill.name,
      markdown: toSkillMd(skill),
      files: skill.files ?? [],
    })),
    model: bot.model,
    text: stale && !command ? withChangedInstructions(persona, text) : text,
    persona,
    transcript:
      branchNote(host, turn.threadId) +
      [side.brief, side.earlier].flatMap((part) => (part ? [`${part}\n\n`] : [])).join("") +
      transcriptForCli(
        history,
        workSteps(threadToolEvents(host.storage, turn.threadId)),
        compactedOf(host, turn.threadId),
      ),
    mode: guestMode ?? (onRunner ? (profile.runnerAcpMode ?? profile.acpMode) : profile.acpMode),
    resumeCursor,
    // Checkpoints of the bot's folder diff each turn and the chat as a whole, and keep the folder
    // as it was before this turn so a branch can revert it.
    chat: String(turn.threadId),
    chatTurn: turn.turnId,
    command,
    // The executor records it before prompting, so a turn handed over again after a restart is
    // checked against the CLI's session instead of running twice.
    deliveryId: deliveryIdOf(turn.botId, turn.turnId, clientIdOfTurn(host.storage, turn.turnId)),
  }

  const gateway = (url: string) => [
    {
      type: "http" as const,
      name: "kriyabot",
      url,
      headers: [{ name: "Authorization", value: `Bearer ${token}` }],
    },
  ]

  const stopKey = cliTurnKey(turn.botId, turn.turnId)

  turn.cli = onRunner ? "runner" : "sandbox"

  const credentials = onRunner ? null : await hub.credentialsFor(profile.id)

  // The turn token and the CLI's login are this turn's secrets too.
  host.state.redactions
    .get(turn.turnId)
    ?.redactor.add([
      token,
      ...Object.values(credentials ?? {}).flatMap((value) =>
        isNonEmptyString(value) ? credentialValues(value) : [],
      ),
    ])

  const send = async () =>
    // On the user's own machine: its logins and files, Kriyabot's tools over the public URL.
    bot.runnerId && runnerEngine.success
      ? {
          ...(await host.env.RUNNER_HUB.getByName(turn.userId).runTurn(
            bot.runnerId,
            {
              ...shared,
              engineId: runnerEngine.data,
              folder: `bot-${turn.botId}`,
              mcpServers: gateway(`${host.env.BETTER_AUTH_URL}/gw/mcp`),
              attachments: files.map((file) => ({ id: file.ref.id, path: file.path })),
            },
            bridge,
            stopKey,
          )),
        }
      : await host.env.SANDBOX.getByName(turn.userId).runAcpTurn(
          {
            ...shared,
            engineId: profile.id,
            stopKey,
            credentials: credentials ?? {},
            cwd: `/workspace/${turn.botId}`,
            mcpServers: gateway(`http://${GATEWAY_HOST}/gw/mcp`),
            // The container may have restarted since earlier messages: their files go back too
            // (the sandbox skips the ones still there).
            files: threadFiles(
              history.filter((message) => message.role === "user"),
              SANDBOX_FILES_KEPT,
            ).map((file) => ({ key: attachmentKey(turn.userId, file.ref.id), path: file.path })),
          },
          bridge,
        )

  // The Sandbox or RunnerHub restarted mid-turn (a deploy): hand the same delivery over once more.
  // It runs only if the CLI's session shows the prompt never arrived; otherwise it fails saying so.
  const result = await send().catch(async (cause: unknown) => {
    if (!isRetryable(cause) || turn.stop.signal.aborted) throw cause

    return send()
  })

  setResumeCursor(host.storage, turn.threadId, result.resumeCursor)
  // A command turn delivered no instructions: an empty hash makes the next turn restate them, both
  // on a new session and when they changed.
  const delivered = command && (stale || !result.resumed) ? "" : personaHash

  setPersonaHash(host.storage, turn.threadId, delivered)
  await hub.noteCliModels(profile.id, result.models)
}

/**
 * `background`: nobody is waiting (a routine), so asks become blocks except reads. `hops`: how
 * many bots deep this turn is.
 */
export async function runTurn(
  host: BotHost,
  threadId: number,
  turnId: number,
  background = false,
  hops = 0,
): Promise<void> {
  let outcome: "done" | "error" = "error"
  let engineLabel = "This engine"
  let subscription = false

  try {
    const owner = parseBotAgentName(host.name)

    if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

    // The owner's limits: a turned-off user or one at the monthly cap gets no turn.
    const refused = await claimTurn(host.env.DB, owner.userId, Date.now())

    if (refused) throw new Error(refusalText(refused))

    const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
    const stored = await hub.getBot(owner.botId)

    // Karta's role is code, so a change to it reaches every user's Karta.
    const withRole = stored?.kind === "karta" ? { ...stored, role: KARTA_ROLE } : stored

    // A second opinion this bot gives as a guest: read-only, on the engine and model asked for.
    const guest = background ? host.state.guestTurns.get(threadId) : undefined
    const guesting = !isUndefined(guest)
    const bot = withRole ? turnBot(withRole, background, guest) : withRole

    const profile = bot ? engineById(bot.engineId) : undefined

    if (!bot || !profile) throw new Error("This bot or its engine no longer exists")

    engineLabel = profile.label.split(" (")[0] ?? profile.label
    subscription = profile.kind === "cli"
    const karta = bot.kind === "karta"

    // Karta's people tools are for the instance's owner and admins only.
    const role = karta ? await roleOf(host.env.DB, owner.userId) : null

    const setupNoteText = karta ? setupNote(await kartaSetup(host, owner.userId)) : ""
    const apiKey = profile.keyProvider ? await hub.getApiKey(profile.keyProvider) : null
    const skills = await hub.skillsForBot(owner.botId)

    const others = (await hub.listBots()).filter(
      (other) => other.id !== owner.botId && other.kind === "bot",
    )

    // A commitment check runs as a background turn in its chat, bound here by the BotAgent.
    const checkId = background ? (host.state.checkTurns.get(threadId) ?? null) : null

    // The user can keep a bot's connected apps out of its routines, check-ins and webhooks.
    const apps = !background || bot.backgroundMcp
    const mcpTools = apps
      ? ToolDef.array().parse(JSON.parse(await hub.toolsForBot(owner.botId)))
      : []

    const offered = [
      ...BUILTIN_TOOLS,
      HISTORY_SEARCH,
      HISTORY_READ,
      ...(checkId ? [COMMITMENT_REPORT] : COMMITMENT_TOOLS),
      DESK_POST,
      ...BROWSER_TOOLS,
      ...(skills.length > 0 ? [SKILL_READ] : []),
      SKILL_SAVE,
      USER_MEMORY_WRITE,
      ROUTINE_PROPOSE,
      // A routine's own run may say it failed, with why.
      ...(routineOfThread(host, threadId) === null ? [] : [ROUTINE_REPORT_FAILURE]),
      FILE_CREATE,
      RENDER_HTML,
      SHOW,
      SUGGEST_REPLIES,
      SKILL_SUGGEST,
      PIN_MESSAGE,
      // A reaction answers the user's own message; background turns have nobody to react to.
      ...(background ? [] : [REACT]),
      ...(karta ? KARTA_TOOLS : []),
      ...(karta && (role === "owner" || role === "admin") ? KARTA_ADMIN_TOOLS : []),
      ...(others.length > 0 && hops < BOT_HOPS_MAX ? [messageBotTool(others)] : []),
      ...mcpTools,
    ]

    const tools = guesting ? guestTools(offered) : offered

    const userMemory = (await hub.getUserMemory()).body

    // Near the model's window: older messages become a summary before this turn.
    const compacted = await compactIfNeeded(host, threadId, async () => {
      const facts = await hub.modelFacts({ engineId: bot.engineId, model: bot.model })

      return facts?.context ?? null
    })

    const history = withTagHint(
      threadMessages(host.storage, threadId),
      {
        skills: skills.map((skill) => skill.name),
        servers: apps ? await hub.serverNamesForBot(owner.botId) : [],
      },
      setupNoteText,
    )

    const side = sideChatContext(host, threadId, turnId)

    const input = buildContext(bot, history, new Date(), {
      memory: promptMemoryOf(host),
      userMemory,
      tools: toolNotes(threadToolEvents(host.storage, threadId)),
      skills: skillIndex(skills),
      compacted,
      timezone: (await host.storage.get<string>(TIMEZONE_KEY)) ?? null,
      notes: [side.brief, side.notes].filter(Boolean).join("\n"),
    })

    if (!input) throw new Error("Nothing to answer in this thread")

    const turn: TurnTools = {
      threadId,
      turnId,
      botId: owner.botId,
      userId: owner.userId,
      defs: new Map(tools.map((def) => [def.name, def])),
      skills: new Map(skills.map((skill) => [skill.name, skill])),
      skillsRead: profile.protocol === "acp" ? null : new Set(),
      hops,
      background,
      calls: [],
      declined: new Set(),
      allowedThisTurn: new Set(),
      gatewayCalls: new Map(),
      stop: new AbortController(),
      cli: null,
      lastActivity: Date.now(),
      lastEventType: null,
      setupNote: setupNoteText,
      preApproved: background ? null : takeDeskAllow(host, threadId),
      checkId,
      readOnly: checkId !== null || guesting,
    }

    host.state.running.set(turnId, turn)

    // What this turn knows that must never reach the log or a browser; a CLI turn adds its own.
    const redactor = new SecretRedactor(apiKey ? [apiKey] : [])

    redactor.add(await secretValues(host))
    host.state.redactions.set(turnId, { threadId, redactor })

    if (profile.protocol === "acp") {
      await runCliTurn(host, turn, bot, profile)
      append(host, threadId, turnId, { type: "done" })
      outcome = "done"

      // Claude Code reports its plan limit as a short reply rather than an error.
      const reply = threadMessages(host.storage, threadId)
        .flatMap((message) =>
          message.turnId === turnId && message.role === "assistant" ? [message.text] : [],
        )
        .join("\n")

      const limit =
        reply.length < 400 && /usage limit/i.test(reply) ? usageLimitIn(reply, Date.now()) : null

      if (limit) {
        await hitLimit(host, threadId, engineLabel, limit)
        outcome = "error"
      }

      // The CLI may end the turn with the edge's 403 page as its whole reply.
      if (!limit && reply.length < 600 && isEdgeBlocked(reply)) {
        await edgeBlocked(
          host,
          { threadId, turnId, background },
          { label: engineLabel, subscription },
          false,
        )
        outcome = "error"
      }

      return
    }

    const refs = recentAttachments(input.messages, TURN_ATTACHMENTS)

    // models.dev says which models see images; only needed when the turn carries files.
    const factsTable = refs.length > 0 ? await loadModelsDev() : null
    const facts = factsTable ? modelFacts(factsTable, profile.id, bot.model) : null

    const attachments =
      refs.length > 0
        ? await loadAttachments(
            { bucket: host.env.BLOBS, ai: host.env.AI, userId: owner.userId },
            refs,
            attachmentCaps(profile.id, bot.model, facts),
          )
        : undefined

    const request: EngineRequest = {
      model: bot.model,
      input,
      metadata: { userId: owner.userId, botId: String(owner.botId), turnId: String(turnId) },
      tools,
      runTool: (call) => runTool(host, turn, call),
      signal: turn.stop.signal,
      // Someone is waiting on a foreground turn: keep it to the time budget.
      budget: !background,
    }

    if (attachments) request.attachments = attachments

    if (apiKey) request.apiKey = apiKey

    const stream = runEngine(
      profile,
      { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
      request,
    )

    for await (const event of stream) {
      appendEngineEvent(host, threadId, turnId, event)

      if (event.type === "done") outcome = "done"

      if (event.type === "done" || event.type === "error") return
    }

    append(host, threadId, turnId, {
      type: "error",
      message: "The engine stopped without finishing",
    })
  } catch (error) {
    // Stopped by the user: what was written so far stands as the reply.
    if (host.state.running.get(turnId)?.stop.signal.aborted) {
      append(host, threadId, turnId, { type: "done" })
      outcome = "done"

      return
    }

    const raw = errorMessage(error, "The reply failed")
    const limit = usageLimitIn(raw, Date.now())

    if (limit) {
      await hitLimit(host, threadId, engineLabel, limit)
      append(host, threadId, turnId, {
        type: "error",
        message: `${engineLabel} usage limit reached. ${limit.estimated ? "Trying again in about an hour." : `It resets at ${new Date(limit.resetsAt).toUTCString()}.`}`,
      })

      return
    }

    if (isEdgeBlocked(raw)) {
      await edgeBlocked(
        host,
        { threadId, turnId, background },
        { label: engineLabel, subscription },
      )

      return
    }

    const failure = classifyUserError(raw, { label: engineLabel, subscription })

    append(host, threadId, turnId, { type: "error", message: userErrorText(failure) })
  } finally {
    const stopped = host.state.running.get(turnId)?.stop.signal.aborted ?? false

    settleMemory(host, threadId, turnId, outcome === "done" && !stopped)

    // Every so many finished chat turns, a cheap call tidies memory in the background.
    if (outcome === "done" && !stopped && !background) countTurnForReview(host)

    host.state.running.delete(turnId)
    host.state.redactions.delete(turnId)
    endTurn(host.storage, turnId, outcome, Date.now())

    // A failed turn holds the queue until the user resumes it; otherwise the next message runs.
    if (outcome !== "done") host.state.pausedQueues.add(threadId)

    // A reply got through: whatever limit this chat hit has lifted.
    if (outcome === "done" && limitOf(host, threadId)) {
      host.sql`DELETE FROM usage_limits WHERE thread_id = ${threadId}`
      publishLimit(host, threadId)
    }

    host.waitUntil(drainQueue(host, threadId))

    if (outcome === "done") host.waitUntil(nameThread(host, threadId))
  }
}
