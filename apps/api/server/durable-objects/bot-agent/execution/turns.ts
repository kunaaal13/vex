import { recentAttachments } from "@vex/core/attachments/content"
import { attachmentCaps } from "@vex/core/attachments/support"
import { threadFiles, workspaceFiles, workspacePrompt } from "@vex/core/attachments/workspace"
import { parseBotAgentName } from "@vex/core/auth/access"
import type { Bot } from "@vex/core/bots/schema"
import { BROWSER_TOOLS } from "@vex/core/browser/browser-catalog"
import { classifyAttemptFailure, type AttemptFailure } from "@vex/core/chat/attempt-failure"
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
} from "@vex/core/chat/context"
import {
  cooldownUntil,
  engineCandidates,
  type EngineReadiness,
  nextEngine,
} from "@vex/core/chat/engine-fallback"
import { type LogEvent, MAX_MESSAGE_LENGTH, type SwitchedEngine } from "@vex/core/chat/events"
import { spokenText } from "@vex/core/chat/second-opinion"
import { tagHint } from "@vex/core/chat/tags"
import { withTagHint } from "@vex/core/chat/tags"
import { userErrorText } from "@vex/core/chat/user-errors"
import { COMMITMENT_REPORT, COMMITMENT_TOOLS } from "@vex/core/commitments/tools"
import { FALLBACK_CARD_CALL, fallbackCard, fallbackCardNeeded } from "@vex/core/desk/desk"
import { DESK_POST } from "@vex/core/desk/tools"
import { GATEWAY_HOST } from "@vex/core/engines/acp-profiles"
import { TURN_ATTACHMENTS } from "@vex/core/engines/attachment-parts"
import {
  engineById,
  type EngineKey,
  type EngineKeyProvider,
  type EngineProfile,
} from "@vex/core/engines/catalog"
import { deliveryIdOf } from "@vex/core/engines/delivery"
import { cliTurnKey } from "@vex/core/engines/delivery"
import type { EngineRequest } from "@vex/core/engines/engine"
import { modelFacts } from "@vex/core/engines/model-facts"
import type { EngineChoice, EngineFailure, EngineSwitchReason } from "@vex/core/engines/status"
import { backgroundNotice, chatNotice, type PushNotice } from "@vex/core/notify/push-messages"
import { finalReply, turnNoticeNeeded } from "@vex/core/notify/turn-notice"
import { obsidianTools } from "@vex/core/plugins/obsidian"
import { CONNECT_APP } from "@vex/core/plugins/schema"
import { StandingPermission } from "@vex/core/protocol/permissions"
import { RunnerEngine, type RunnerTurn } from "@vex/core/protocol/runner"
import { ROUTINE_PROPOSE, ROUTINE_REPORT_FAILURE } from "@vex/core/routines/routine-tools"
import { pushAllowed } from "@vex/core/routines/run-rules"
import { isQuietReply } from "@vex/core/routines/watch"
import { readBareConfirmation } from "@vex/core/rules/conversation"
import { type SkillDoc, toSkillMd } from "@vex/core/skills/skill-md"
import { skillIndex } from "@vex/core/skills/skill-prompt"
import { ASK_USER } from "@vex/core/tools/ask-user"
import {
  BOT_HOPS_MAX,
  BUILTIN_TOOLS,
  TREG_DOMAIN_METRICS,
  FILE_CREATE,
  HISTORY_READ,
  HISTORY_SEARCH,
  messageBotTool,
  HTML_PREVIEW,
  RENDER_HTML,
  SKILL_READ,
  SKILL_SAVE,
  USER_MEMORY_WRITE,
} from "@vex/core/tools/builtin-catalog"
import { GAVE_UP_TEXT, retryText } from "@vex/core/tools/delegation"
import { NOTIFY_ME } from "@vex/core/tools/notify-me"
import { PIN_MESSAGE } from "@vex/core/tools/pin-message"
import { REACT, SHOW, SKILL_SUGGEST, SUGGEST_REPLIES } from "@vex/core/tools/reply-tools"
import { ToolDef } from "@vex/core/tools/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { isNonEmptyString, isUndefined } from "@vex/core/utils/guards"
import { sha256Text } from "@vex/core/utils/hash"
import { credentialValues, SecretRedactor } from "@vex/core/vault/redact"
import { VECTOR_ROLE } from "@vex/core/vector/role"
import { setupNote } from "@vex/core/vector/snapshot"
import { VECTOR_ADMIN_TOOLS, VECTOR_TOOLS } from "@vex/core/vector/tools"
import { loadModelsDev } from "@vex/engines/models-dev"
import { runEngine } from "@vex/engines/run-engine"
import { loadAttachments } from "@vex/server/attachments/load"
import { attachmentKey } from "@vex/server/attachments/store"
import { roleOf } from "@vex/server/auth/accounts"
import { mintTurnToken, TURN_TOKEN_TTL_MS } from "@vex/server/auth/turn-token"
import { openCards } from "@vex/server/chat/card-queries"
import {
  legacyAllowedActionClasses,
  legacyBlockedActionClasses,
} from "@vex/server/chat/consent-store"
import { interruptOpenTurns } from "@vex/server/chat/event-store"
import {
  clientIdOfTurn,
  lastSeqOf,
  ownerTextOfTurn,
  threadMessages,
  threadToolEvents,
  turnOfClientId,
} from "@vex/server/chat/history-store"
import { backfillThreadTitles, openTurnOf, startTurn } from "@vex/server/chat/thread-store"
import { recordAccountUsageAdjustment } from "@vex/server/database/account-usage-adjustments"
import { accountUsageDatabase } from "@vex/server/database/account-usage-routing"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import {
  personaHashOf,
  resumeCursorOf,
  setPersonaHash,
  setResumeCursor,
} from "@vex/server/engines/session-store"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { discardStaged } from "@vex/server/memory/stage"
import { runTurnFacts } from "@vex/server/routines/routine-store"
import {
  accountRefusal,
  claimTurn,
  hasPaidAccess,
  isDisabled,
  refusalText,
} from "@vex/server/usage/monthly-turns"
import { getAgentByName } from "agents"

import type { UserHub } from "../../user-hub"
import { recentPushes, routineOfThread } from "../automation/routines"
import { SANDBOX_FILES_KEPT, TIMEZONE_KEY } from "../constants"
import { branchNote, compactedOf, compactIfNeeded, nameThread } from "../conversation/chats"
import {
  append,
  appendEngineEvent,
  flushText,
  publish,
  publishThreads,
} from "../conversation/events"
import { sideChatContext } from "../conversation/side-chats"
import { deskPostedIn, postBotCard } from "../desk"
import type { BotHost } from "../host"
import { countTurnForReview, promptMemoryOf, settleMemory } from "../memory"
import {
  resolveConversationalPermissions,
  runApprovedCalls,
  showPermissionMessages,
  turnDisplayedPermissionRequest,
  type ApprovedCall,
} from "../permission-conversation"
import { cliPermission, runTool } from "../tools/dispatch"
import { secretValues } from "../tools/secrets"
import type {
  BackgroundTurn,
  BackgroundTurnInput,
  GuestEngine,
  TurnMode,
  TurnTools,
} from "../types"
import { vectorSetup } from "../vector"
import { chatBot, chatWorkFolder, refreshChatGit } from "../workspace/projects"
import { apiAttempt, cliAttempt, checkTurnDispatch, runAttempts, type Attempt } from "./attempt"
import { CliBridge, isRetryable } from "./cli-bridge"
import { closeExecutionTurn, recordClosedTurn } from "./close-turn"
import { cliCommandsOf, saveCliCommands } from "./commands"
import { continueStalled } from "./continuation"
import { takeDeskAllow } from "./desk-actions"
import { edgeBlocked } from "./edge-retry"
import { hitLimit, limitOf, publishLimit } from "./limits"
import { choiceKey, modelUnsupported, unsupportedModels } from "./model-gate"
import { stopForTurn, watchTurn } from "./queue"
import { drainQueue } from "./queue-admission"
import { publishQueue } from "./queue-state"
import { finalizeTurn } from "./turn-finalization"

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

  // No executor survives this owner's restart to drain its waiting messages. Keep Resume visible
  // even on a later eviction, after the original turn has already been marked interrupted.
  for (const row of host.sql<{ thread_id: number }>`SELECT DISTINCT thread_id FROM queued`) {
    host.state.pausedQueues.add(row.thread_id)
  }

  const interrupted = interruptOpenTurns(host.storage, Date.now())

  for (const record of interrupted) {
    recordClosedTurn(host, record.threadId, record.turnId)
    publish(host, record)
  }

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

  if (host.state.pendingClosures.has(threadId) || openTurnOf(host.storage, threadId))
    return { status: "busy" }

  const turnId = startTurn(host.storage, threadId, Date.now())

  const userMessage: Extract<LogEvent, { type: "user_msg" }> = {
    type: "user_msg",
    text: input.text.slice(0, MAX_MESSAGE_LENGTH),
    clientId,
    origin: input.origin,
  }

  if (input.attachments?.length) userMessage.attachments = [...input.attachments]

  append(host, threadId, turnId, userMessage)
  publishThreads(host)

  const mode: TurnMode = { background: !input.interactive, hops: input.hops ?? 0 }

  if (!isUndefined(input.guest)) mode.guest = input.guest

  if (input.checkId) mode.checkId = input.checkId

  const run = () => runTurn(host, threadId, turnId, mode)
  const outcome = input.watched
    ? await watchTurn(host, threadId, turnId, run)
    : (await run(), "finished")

  if (outcome === "stop_unconfirmed") {
    return {
      status: "stop_unconfirmed",
      reply: "This turn went quiet. I could not confirm it stopped, so I did not run it again.",
    }
  }

  // A settled local attempt can retry once, as before.
  if (outcome === "stalled") {
    if (input.clientId.endsWith(":retry")) return { status: "ran", turnId, reply: GAVE_UP_TEXT }

    // The retry note is Vex's own words, so the whole retried message is never the person's.
    return backgroundTurn(host, {
      ...input,
      text: retryText(input.text),
      clientId: `${input.clientId}:retry`,
      origin: input.origin === "user" ? "synthetic" : input.origin,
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
  const silent =
    input.notify === false ||
    input.quiet?.(reply) === true ||
    isQuietReply(reply) ||
    turnDisplayedPermissionRequest(host, threadId, turnId)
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
    posted: deskPostedIn(host, threadId, turnId),
    waiting,
    interactive,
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
export async function chatTurn(
  host: BotHost,
  threadId: number,
  turnId: number,
  queued = false,
): Promise<void> {
  await runTurn(host, threadId, turnId, { queued })

  if (!turnNoticeNeeded({ waiting: delegationsOut(host, turnId), silent: false, capped: false })) {
    return
  }

  // Stopped before the work was done: carried on by itself, and that turn tells the user.
  if (await continueStalled(host, threadId, turnId)) return

  if (turnDisplayedPermissionRequest(host, threadId, turnId)) return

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
export async function tellUser(
  host: Pick<BotHost, "name" | "env">,
  notice: (bot: { id: number; name: string }) => PushNotice,
): Promise<void> {
  const owner = parseBotAgentName(host.name)

  if (!owner) return

  // Every step reaches the hub, and a caller logs its run after this whatever happens here.
  try {
    const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
    const bot = await hub.getBot(owner.botId)

    if (!bot) return

    await hub.notify(notice(bot))
  } catch {
    console.warn("Could not send this bot's notice.")
  }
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
  setup: TurnSetup,
  bot: Bot,
  profile: EngineProfile,
): Promise<string> {
  const { host, turn, hub, usage } = setup

  const history = threadMessages(host.storage, turn.threadId)
  const asked = history.findLast((m) => m.role === "user")

  if (!asked || (!asked.text && !asked.attachments?.length)) {
    throw new Error("Nothing to answer in this thread")
  }

  // A project chat works in its project's folder on the bot's runner; others in the bot's folder.
  const place = await chatWorkFolder(host, turn.userId, turn.threadId, bot)

  if (place.kind === "refused") throw new Error(place.message)

  const project = place.kind === "project" ? place.project : undefined

  // Older runners accept `.kriya/` but not `.vex/` on the wire. Both versions ignore it in git.
  const files = workspaceFiles(asked.firstSeq, asked.attachments ?? []).map((file) =>
    project ? { ref: file.ref, path: `.kriya/${file.path}` } : file,
  )

  const hint = tagHint(asked.text, {
    skills: setup.skills.map((skill) => skill.name),
    servers: setup.servers,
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
        [
          workspacePrompt(spokenText(asked), files),
          hint,
          side.fresh,
          turn.setupNote,
          turn.permissionNote,
        ]
          .filter(Boolean)
          .join("\n\n"),
        clock,
      )

  // Vex's own tools (memory, web_fetch, the user's MCP servers) reach the CLI through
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
    memoryNotes(promptMemoryOf(host), setup.userMemory),
  ]
    .filter(Boolean)
    .join("\n\n")

  const personaHash = await sha256Text(persona)
  // Another engine's session cannot be continued: a chat moving between CLIs (a fallback) starts
  // fresh, with the handoff below as its context.
  const resumeCursor = resumeCursorOf(host.storage, turn.threadId, profile.id)

  // A resumed session keeps the instructions it began with: restate them when they changed.
  const stale = resumeCursor !== null && personaHashOf(host.storage, turn.threadId) !== personaHash

  const runnerEngine = RunnerEngine.safeParse(profile.id)
  const onRunner = Boolean(bot.runnerId && runnerEngine.success)

  // A guest giving a second opinion runs in the CLI's read-only mode where it has one.
  const guestMode = setup.guesting ? profile.readOnlyAcpMode : undefined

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
        // Up to the message being answered: what a failed engine wrote after it (a fallback) is
        // not part of the chat the next engine picks up.
        history.slice(0, history.lastIndexOf(asked) + 1),
        workSteps(threadToolEvents(host.storage, turn.threadId)),
        compactedOf(host, turn.threadId),
      ),
    mode: guestMode ?? (onRunner ? (profile.runnerAcpMode ?? profile.acpMode) : profile.acpMode),
    resumeCursor,
    // Checkpoints of the bot's folder diff each turn and the chat as a whole, and keep the folder
    // as it was before this turn so a branch can revert it.
    chat: String(turn.threadId),
    chatTurn: turn.turnId,
    // Only calls to these are hidden and answered for the gateway, on the runner and in the sandbox.
    gatewayTools: [...turn.defs.keys()],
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

  const runnerTurn = (engineId: RunnerEngine): RunnerTurn => {
    const sent: RunnerTurn = {
      ...shared,
      engineId,
      folder: `bot-${turn.botId}`,
      mcpServers: gateway(`${host.env.VEX_ORIGIN}/gw/mcp`),
      attachments: files.map((file) => ({ id: file.ref.id, path: file.path })),
    }

    if (project) sent.project = project

    return sent
  }

  const send = async () => {
    // The sandbox registers its stop key as it launches. Recheck after setup and on retry.
    await checkDispatch(host, turn)

    // On the user's own machine: its logins and files, Vex's tools over the public URL.
    if (bot.runnerId && runnerEngine.success) {
      const result = await host.env.RUNNER_HUB.getByName(turn.userId)
        .runTurn(bot.runnerId, runnerTurn(runnerEngine.data), bridge, stopKey)
        .catch((cause: unknown) => {
          // A failed RPC may have reached the runner before the hub restarted.
          usage.mayHaveRun = true

          throw cause
        })

      if ("kind" in result) {
        usage.undeliveredPilot = true

        throw new Error(result.message)
      }

      usage.mayHaveRun = true

      return { ...result }
    }

    usage.mayHaveRun = true

    return await host.env.SANDBOX.getByName(turn.userId).runAcpTurn(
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
  }

  // The Sandbox or RunnerHub restarted mid-turn (a deploy): hand the same delivery over once more.
  // It runs only if the CLI's session shows the prompt never arrived; otherwise it fails saying so.
  const result = await send().catch(async (cause: unknown) => {
    if (!isRetryable(cause) || turn.stop.signal.aborted) throw cause

    return send()
  })

  setResumeCursor(host.storage, turn.threadId, result.resumeCursor, profile.id)
  // A command turn delivered no instructions: an empty hash makes the next turn restate them, both
  // on a new session and when they changed.
  const delivered = command && (stale || !result.resumed) ? "" : personaHash

  setPersonaHash(host.storage, turn.threadId, delivered)
  await hub.noteCliModels(profile.id, result.models)

  return result.stopReason
}

/** Evidence shared across engine attempts so one admitted turn is settled once. */
interface TurnUsage {
  undeliveredPilot: boolean
  mayHaveRun: boolean
}

/** What every engine's go at one turn shares. */
interface TurnSetup {
  host: BotHost
  turn: TurnTools
  /** The user's hub, resolved once here instead of once per engine attempt and per CLI turn. */
  hub: DurableObjectStub<UserHub>
  /** The bot as stored, with Vector's role and the background model applied. */
  bot: Bot
  /** A second opinion given as a guest: a CLI runs in its read-only mode where it has one. */
  guesting: boolean
  tools: readonly ToolDef[]
  skills: readonly SkillDoc[]
  /** The MCP server names its messages may tag with `#name`. */
  servers: readonly string[]
  apps: boolean
  setupNoteText: string
  userMemory: string
  engineKeyOf: (provider: EngineKeyProvider) => Promise<EngineKey | null>
  usage: TurnUsage
}

/** An engine's name for messages: "Claude Code", not "Claude Code (your Claude plan …)". */
const shortLabel = (profile: EngineProfile) => profile.label.split(" (")[0] ?? profile.label

function checkDispatch(host: BotHost, turn: TurnTools): Promise<void> {
  return checkTurnDispatch(turn.stop, () => isDisabled(host.env, turn.userId))
}

/**
 * `background`: nobody is waiting (a routine), so asks become blocks except reads. `hops`: how
 * many bots deep this turn is. The turn runs on the bot's main engine, or on the next of its
 * fallbacks when that one hits a limit, runs out of credits, loses its sign-in or fails at the
 * provider (`@vex/core/chat/engine-fallback`); each turn starts from the main engine again.
 */
export async function runTurn(
  host: BotHost,
  threadId: number,
  turnId: number,
  mode: TurnMode = {},
): Promise<void> {
  const { background = false, hops = 0, queued = false } = mode
  let outcome: "done" | "error" = "error"
  const usage: TurnUsage = { undeliveredPilot: false, mayHaveRun: false }
  let usageClaim: { userId: string; at: number } | null = null
  let engineLabel = "This engine"
  let subscription = false
  const stop = stopForTurn(host, turnId)

  try {
    stop.signal.throwIfAborted()

    const owner = parseBotAgentName(host.name)

    if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

    const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

    // The bot's record and the account verdict are independent reads, so they leave together.
    const [found, blockedAtStart] = await Promise.all([
      hub.getBot(owner.botId),
      accountRefusal(host.env, owner.userId),
    ])

    // A chat that picked where it runs (a runner or the cloud) runs there, not where the bot does.
    const stored = found ? chatBot(host, threadId, found) : found

    // Vector's role is code, so a change to it reaches every user's Vector.
    const withRole = stored?.kind === "vector" ? { ...stored, role: VECTOR_ROLE } : stored

    // A second opinion this bot gives as a guest: read-only, on the engine and model asked for.
    const guest = background ? mode.guest : undefined
    const guesting = !isUndefined(guest)
    const bot = withRole ? turnBot(withRole, background, guest) : withRole

    if (!bot || !engineById(bot.engineId)) {
      throw new Error("This bot or its engine no longer exists")
    }

    // A guest answers on the engine it was asked for, so it never falls back.
    const main = { engineId: bot.engineId, model: bot.model }
    const choices = engineCandidates(main, guesting ? [] : bot.fallbacks)
    const unsupported = await unsupportedModels(hub, choices, stop.signal)

    // A stop during the lookup ends here: nothing is refused, recorded or claimed for it.
    stop.signal.throwIfAborted()

    // The bot's own model is a settings problem, not a provider failure: say so and stop. It goes
    // nowhere near the classifier, so it writes no engine health and no engine switch.
    if (unsupported.has(choiceKey(main))) {
      append(host, threadId, turnId, {
        type: "error",
        message: userErrorText({
          kind: "unknown",
          message: modelUnsupported(main.model),
          ref: "unknown/model-unsupported",
        }),
      })

      return
    }

    // The owner's limits: a turned-off user, an ended purchase or one at the monthly cap gets no
    // turn. Decided after the model check, so a bot that could not run does not spend one of the
    // owner's turns, and before anything this turn would set up or spend. The verdict was read
    // alongside the bot above, so deciding it here costs no round trip of its own.
    stop.signal.throwIfAborted()
    const claimedAt = Date.now()
    const refused =
      blockedAtStart ??
      (await claimTurn(await accountUsageDatabase(host.env, owner.userId), owner.userId, claimedAt))

    if (refused) {
      append(host, threadId, turnId, {
        type: "error",
        message: userErrorText({
          kind: "unknown",
          message: refusalText(refused),
          ref: `unknown/account-${refused.reason}`,
        }),
      })

      return
    }

    usageClaim = { userId: owner.userId, at: claimedAt }

    stop.signal.throwIfAborted()

    // A fallback on an unusable model would reproduce the same defect the moment the main engine
    // fails, so the list the turn may dispatch is the one the gate approved.
    const candidates = choices.filter((choice) => !unsupported.has(choiceKey(choice)))

    const vector = bot.kind === "vector"

    // A commitment check runs as a background turn in its chat, bound here by the BotAgent.
    const checkId = background ? (mode.checkId ?? null) : null

    // The user can keep a bot's connected apps out of its routines, check-ins and webhooks.
    const apps = !background || bot.backgroundMcp

    // A rule read that fails is not an empty policy: the turn keeps the flag and refuses state
    // changes it cannot be sure are allowed.
    const loadStanding = async (): Promise<{ rules: StandingPermission[]; ok: boolean }> => {
      try {
        const rules = StandingPermission.array().parse(
          await hub.standingPermissionsForBot(owner.botId),
        )

        return { rules, ok: true }
      } catch {
        return { rules: [], ok: false }
      }
    }

    const {
      role,
      setupNoteText,
      skills,
      bots,
      mcpTools,
      servers,
      preview,
      guardLookup,
      byokLookup,
      initialStanding,
      statuses,
      obsidianVaults,
      fundedTreg,
    } = await loadTurnContext(host, hub, owner, {
      vector,
      apps,
      candidates,
      guesting,
      loadStanding,
    })

    const others = bots.filter((other) => other.id !== owner.botId && other.kind === "bot")

    stop.signal.throwIfAborted()

    const redactor = new SecretRedactor(await secretValues(host))

    if (byokLookup.key) redactor.add(credentialValues(byokLookup.key))

    host.state.redactions.set(turnId, { threadId, redactor, ids: new Map() })
    stop.signal.throwIfAborted()

    const {
      standingPermissions,
      policyUnavailable,
      trustedPrompt,
      permissionNote,
      gateNote,
      approvedCalls,
      turnClientId,
    } = await bootstrapPermissions(host, {
      owner,
      bot,
      others,
      threadId,
      turnId,
      background,
      queued,
      stop,
      initialStanding,
      loadStanding,
    })

    stop.signal.throwIfAborted()

    const tools = turnCatalogue(host, {
      threadId,
      background,
      hops,
      checkId,
      guesting,
      vector,
      role,
      skills,
      preview,
      others,
      obsidianVaults,
      mcpTools,
      fundedTreg,
    })

    const turn: TurnTools = {
      threadId,
      turnId,
      botId: owner.botId,
      botName: bot.name,
      userId: owner.userId,
      defs: new Map(tools.map((def) => [def.name, def])),
      skills: new Map(skills.map((skill) => [skill.name, skill])),
      skillsRead: null,
      hops,
      background,
      calls: [],
      declined: new Set(),
      trustedPrompt,
      untrustedObservations: [],
      standingPermissions,
      policyUnavailable,
      loadStanding,
      legacyDenied: legacyBlockedActionClasses(host.storage),
      legacyAllowed: legacyAllowedActionClasses(host.storage),
      denialsThisTurn: 0,
      runnerCanGuard: guardLookup.canGuard,
      byokTypeSafeKey: byokLookup.key,
      reviewerLookupFailed: !guardLookup.ok || !byokLookup.ok,
      askedConsent: false,
      evalLock: Promise.resolve(),
      pendingReads: new Set(),
      turnRuleAllows: new Map(),
      permissionNote,
      gateNote,
      gatewayCalls: new Map(),
      stop,
      cli: null,
      lastActivity: Date.now(),
      lastEventType: null,
      setupNote: setupNoteText,
      // Bound to the Desk message's own client id, so no other turn in the chat can take it.
      preApproved: background ? null : takeDeskAllow(host, turnClientId),
      checkId,
      readOnly: checkId !== null || guesting,
    }

    // Register first so a concurrent disconnect can abort the turn while its account is rechecked.
    host.state.running.set(turnId, turn)

    await checkDispatch(host, turn)

    // An approval the person just gave is run here, in the same turn, through the same gate: the
    // action happens when they say yes, not if the model happens to repeat the call.
    if (approvedCalls.length > 0) {
      usage.mayHaveRun = true
      const ran = await runApprovedCalls(host, turn, approvedCalls)

      if (ran.note) turn.permissionNote = [turn.permissionNote, ran.note].filter(Boolean).join("\n")

      if (ran.gateNote) turn.gateNote = ran.gateNote
    }

    const setup: TurnSetup = {
      host,
      turn,
      hub,
      bot,
      guesting,
      tools,
      skills,
      servers,
      apps,
      setupNoteText,
      userMemory: (await hub.getUserMemory()).body,
      engineKeyOf: (provider) => hub.engineKey(provider),
      usage,
    }

    const readiness = statuses.map((status) => ({
      engineId: status.engineId,
      // A CLI on the user's own runner signs in there, which the hub cannot see.
      ready:
        status.signedIn ||
        (status.kind === "cli" &&
          bot.runnerId !== null &&
          RunnerEngine.safeParse(status.engineId).success),
      windows: status.plan?.windows ?? [],
    }))

    const failures = statuses.flatMap((status) => status.failures)
    const tried: EngineChoice[] = []
    const picked = nextEngine({ candidates, tried, failures, readiness, now: Date.now() })
    const first = picked?.choice ?? main
    const [passed] = picked?.passed ?? []

    // The main engine was passed over before it ran: the chat says why, as for a failure.
    if (passed) logSwitch(host, threadId, turnId, passed.choice, first, passed.reason)

    outcome = await runAttempts(
      first,
      async (choice) => {
        stop.signal.throwIfAborted()

        const profile = engineById(choice.engineId)

        if (!profile) throw new Error("This bot or its engine no longer exists")

        engineLabel = shortLabel(profile)
        subscription = profile.kind === "cli"
        tried.push(choice)

        // A thrown failure waits for the fallback too; if it stands, it is thrown again below.
        const attempt = await runOn(setup, { ...bot, ...choice }, profile).catch(
          (cause: unknown): Attempt => ({
            kind: "failed",
            failure: classifyAttemptFailure(
              errorMessage(cause, "The reply failed"),
              { label: engineLabel, subscription },
              Date.now(),
            ),
            settle: () => Promise.reject(cause),
          }),
        )

        if (attempt.kind === "failed") stop.signal.throwIfAborted()

        if (
          attempt.kind === "ended" &&
          attempt.outcome === "done" &&
          failures.some((failure) => failure.engineId === profile.id)
        ) {
          host.waitUntil(hub.clearEngineFailures({ engineId: profile.id }).catch(() => undefined))
        }

        return attempt
      },
      (choice, failure) =>
        fallBack(host, turn, { choice, failure, candidates, tried, failures, readiness }),
    )
  } catch (error) {
    // Whatever the engine did, what the gate already did is said before the failure is.
    const live = host.state.running.get(turnId)

    if (live) showPermissionMessages(host, live)

    // Stopped by the user: what was written so far stands as the reply.
    if (stop.signal.aborted) {
      append(host, threadId, turnId, { type: "done" })
      outcome = "done"

      return
    }

    const raw = errorMessage(error, "The reply failed")
    const { presentation } = classifyAttemptFailure(
      raw,
      { label: engineLabel, subscription },
      Date.now(),
    )

    if (presentation.kind === "limit") {
      const { limit } = presentation
      const when = limit.estimated
        ? "It lifts in about an hour."
        : `It lifts at ${new Date(limit.resetsAt).toUTCString()}.`

      await hitLimit(host, threadId, engineLabel, limit)
      append(host, threadId, turnId, {
        type: "error",
        message: userErrorText({
          kind: "rate",
          message: `${engineLabel} reached its usage limit. ${when}`,
          ref: "rate/limit",
        }),
      })

      return
    }

    if (presentation.kind === "edge") {
      await edgeBlocked(
        host,
        { threadId, turnId, background },
        { label: engineLabel, subscription },
      )

      return
    }

    append(host, threadId, turnId, { type: "error", message: userErrorText(presentation.error) })
  } finally {
    await finishTurn(host, { threadId, turnId, background, outcome, stop, usage, usageClaim })
  }
}

/** The bot's owner, as its instance name says: the user and the bot. */
interface TurnOwner {
  userId: string
  botId: number
}

/** The standing rules a turn starts from, and whether reading them worked. */
interface StandingLookup {
  rules: StandingPermission[]
  ok: boolean
}

/**
 * Phase: everything the turn needs from the user's hub and the runner. Every read is keyed by this
 * user and this bot, and none depends on another, so they leave at once: one wait for the slowest
 * instead of ten waits adding their latencies up before the turn can start.
 */
async function loadTurnContext(
  host: BotHost,
  hub: DurableObjectStub<UserHub>,
  owner: TurnOwner,
  input: {
    vector: boolean
    apps: boolean
    candidates: readonly EngineChoice[]
    guesting: boolean
    loadStanding: () => Promise<StandingLookup>
  },
) {
  const { vector, apps, candidates, guesting, loadStanding } = input
  const runners = host.env.RUNNER_HUB.getByName(owner.userId)
  const [
    role,
    setupNoteText,
    skills,
    bots,
    mcpTools,
    servers,
    preview,
    guardLookup,
    byokLookup,
    initialStanding,
    statuses,
    obsidianVaults,
    fundedTreg,
  ] = await Promise.all([
    // Vector's people tools are for the instance's owner and admins only.
    vector ? roleOf(host.env.DB, owner.userId) : null,
    vector ? vectorSetup(host, owner.userId).then((snapshot) => setupNote(snapshot)) : "",
    hub.skillsForBot(owner.botId),
    hub.listBots(),
    apps
      ? hub.toolsForBot(owner.botId).then((json) => ToolDef.array().parse(JSON.parse(json)))
      : [],
    // A CLI turn's tag hint names them whatever runs it, so this read is never skipped.
    hub.serverNamesForBot(owner.botId),
    runners.canPreview(),
    runners
      .canGuard()
      .then((canGuard) => ({ ok: true, canGuard }))
      .catch(() => ({ ok: false, canGuard: false })),
    hub
      .getApiKey("typesafe")
      .then((key) => ({ ok: true, key }))
      .catch(() => ({ ok: false, key: null })),
    loadStanding(),
    // Only a bot with fallbacks needs the engines' state, so the others skip reading it.
    candidates.length > 1 ? hub.engineStatus().catch(() => []) : [],
    guesting ? [] : hub.obsidianVaultsForBot({ botId: owner.botId }).catch(() => []),
    apps && !guesting && host.env.TREG_FUNDED_TOKEN?.trim()
      ? hasPaidAccess(host.env, owner.userId).catch(() => false)
      : false,
  ])

  return {
    role,
    setupNoteText,
    skills,
    bots,
    mcpTools,
    servers,
    preview,
    guardLookup,
    byokLookup,
    initialStanding,
    statuses,
    obsidianVaults,
    fundedTreg,
  }
}

/**
 * Phase: the person's own words that started this turn (none for a background or synthetic turn),
 * and what they settled: a consent given or refused in plain words, a standing rule changed.
 */
async function bootstrapPermissions(
  host: BotHost,
  input: {
    owner: TurnOwner
    bot: Bot
    others: readonly Bot[]
    threadId: number
    turnId: number
    background: boolean
    queued: boolean
    stop: AbortController
    initialStanding: StandingLookup
    loadStanding: () => Promise<StandingLookup>
  },
) {
  const { owner, bot, others, threadId, turnId, background, queued, stop, loadStanding } = input

  let standingPermissions = input.initialStanding.rules
  let policyUnavailable = !input.initialStanding.ok
  let trustedPrompt = ""
  let permissionNote = ""
  let gateNote: string | null = null
  let approvedCalls: ApprovedCall[] = []

  const turnClientId = clientIdOfTurn(host.storage, turnId)

  if (!background) {
    trustedPrompt = ownerTextOfTurn(host.storage, turnId) ?? ""
    const confirmation = readBareConfirmation(trustedPrompt)

    // This reply could have been queued before the question reached the browser.
    if (queued && confirmation !== "none") trustedPrompt = ""

    if (trustedPrompt) {
      const resolved = await resolveConversationalPermissions(host, {
        botId: owner.botId,
        botName: bot.name,
        availableBotNames: [bot, ...others].map((entry) => entry.name),
        threadId,
        turnId,
        userMessage: trustedPrompt,
        standingPermissions,
        signal: stop.signal,
      }).catch(() => ({ note: "", standingChanged: false, approved: [], gateNote: null }))

      permissionNote = resolved.note
      approvedCalls = resolved.approved
      gateNote = resolved.gateNote

      if (resolved.standingChanged) {
        const refreshed = await loadStanding()

        standingPermissions = refreshed.rules
        policyUnavailable = !refreshed.ok
      }
    }

    // A bare confirmation can settle a recorded proposal, never authorize the next tool.
    if (confirmation !== "none") trustedPrompt = ""
  }

  return {
    standingPermissions,
    policyUnavailable,
    trustedPrompt,
    permissionNote,
    gateNote,
    approvedCalls,
    turnClientId,
  }
}

/** Phase: the tools this turn offers its engine, from what the context fan-out found. */
function turnCatalogue(
  host: BotHost,
  input: {
    threadId: number
    background: boolean
    hops: number
    checkId: string | null
    guesting: boolean
    vector: boolean
    role: Awaited<ReturnType<typeof roleOf>> | null
    skills: readonly SkillDoc[]
    preview: boolean
    others: readonly Bot[]
    obsidianVaults: Parameters<typeof obsidianTools>[0]
    mcpTools: readonly ToolDef[]
    fundedTreg: boolean
  },
): ToolDef[] {
  const { threadId, background, hops, checkId, vector, role, skills, preview, others } = input
  const webSearchAvailable = Boolean(host.env.TINYFISH_API_KEY || host.env.EXA_API_KEY)
  const canConnectApp =
    !background &&
    checkId === null &&
    !input.guesting &&
    input.mcpTools.some((tool) => tool.actionClass === "mcp:composio")
  const offered = [
    ...BUILTIN_TOOLS.filter((tool) => webSearchAvailable || tool.name !== "web_search"),
    ...(input.fundedTreg ? [TREG_DOMAIN_METRICS] : []),
    ...(canConnectApp ? [CONNECT_APP] : []),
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
    ...(preview ? [HTML_PREVIEW] : []),
    RENDER_HTML,
    SHOW,
    SUGGEST_REPLIES,
    SKILL_SUGGEST,
    PIN_MESSAGE,
    // A reaction answers the user's own message; background turns have nobody to react to.
    ...(background ? [] : [REACT]),
    ...(vector ? VECTOR_TOOLS : []),
    ...(vector && (role === "owner" || role === "admin") ? VECTOR_ADMIN_TOOLS : []),
    ...(others.length > 0 && hops < BOT_HOPS_MAX ? [messageBotTool(others)] : []),
    ...obsidianTools(input.obsidianVaults, checkId !== null),
    ...input.mcpTools,
  ]

  return input.guesting ? guestTools(offered) : offered
}

/**
 * Phase: whatever happened, the turn is settled once: a turn that never reached its runner is
 * refunded, memory settles, the turn closes (or its closure is held for an explicit resume), and
 * the chat's queue, title and git state move on.
 */
async function finishTurn(
  host: BotHost,
  input: {
    threadId: number
    turnId: number
    background: boolean
    outcome: "done" | "error"
    stop: AbortController
    usage: TurnUsage
    usageClaim: { userId: string; at: number } | null
  },
): Promise<void> {
  const { threadId, turnId, background, stop, usage, usageClaim } = input
  let { outcome } = input

  if (usageClaim && usage.undeliveredPilot && !usage.mayHaveRun) {
    await recordAccountUsageAdjustment(host.env, usageClaim.userId, usageClaim.at, {
      turnsDelta: -1,
      id: `refund:${host.name}:${turnId}:${usageClaim.at}`,
    }).catch(() => {
      console.warn("Could not refund a turn that never reached the InstaBox runner.")
    })
  }

  const stopped = stop.signal.aborted

  const endedAt = Date.now()

  outcome = finalizeTurn(outcome, outcome === "done" && !stopped && !background, {
    settleMemory: () => settleMemory(host, threadId, turnId, outcome === "done" && !stopped),
    reviewMemory: () => countTurnForReview(host),
    pause: () => {
      host.state.pausedQueues.add(threadId)
    },
    reportFailure: () => {
      append(host, threadId, turnId, {
        type: "error",
        message: userErrorText({
          kind: "storage",
          message:
            "This reply could not be saved, so it may be missing after a reload. New messages wait until you resume the queue.",
          ref: "storage/save",
        }),
      })
    },
    release: () => {
      host.state.running.delete(turnId)
      host.state.turnStops.delete(turnId)
      host.state.redactions.delete(turnId)
    },
    end: (status) => closeExecutionTurn(host, { threadId, turnId, endedAt, outcome: status }),
    retainClosure: (status) => {
      host.state.pendingClosures.set(threadId, { turnId, outcome: status, endedAt })
    },
    publishPaused: () => publishQueue(host, threadId),
  })

  // A failed turn holds the queue until the user resumes it; otherwise the next message runs.
  if (outcome !== "done") host.state.pausedQueues.add(threadId)

  // A reply got through: whatever limit this chat hit has lifted.
  if (outcome === "done" && limitOf(host, threadId)) {
    host.sql`DELETE FROM usage_limits WHERE thread_id = ${threadId}`
    publishLimit(host, threadId)
  }

  host.waitUntil(drainQueue(host, threadId))

  if (outcome === "done") host.waitUntil(nameThread(host, threadId))

  // A project chat's branch may now have a pull request; finding it links the chat.
  if (outcome === "done") host.waitUntil(refreshChatGit(host, threadId))
}

/** What `fallBack` decides from: the engine that just failed, how, and the turn's candidates. */
interface FailedAttempt {
  choice: EngineChoice
  failure: AttemptFailure
  candidates: readonly EngineChoice[]
  tried: readonly EngineChoice[]
  failures: EngineFailure[]
  readiness: readonly EngineReadiness[]
}

/**
 * After an engine failed: when the failure is one a fallback takes (a limit, missing credits, a
 * refused sign-in, a provider error), records it for every bot and, if another candidate is ready,
 * logs the switch and returns it. Null: the failure stands.
 */
async function fallBack(
  host: BotHost,
  turn: TurnTools,
  failed: FailedAttempt,
): Promise<EngineChoice | null> {
  const { choice, failure: classified } = failed

  // Stopped by the user, or the vendor's edge (retried on its own): no other engine takes over.
  if (turn.stop.signal.aborted || !classified.fallback) return null

  const now = Date.now()
  const limit = classified.presentation.kind === "limit" ? classified.presentation.limit : null
  const reason = classified.fallback

  const failure: EngineFailure = {
    engineId: choice.engineId,
    model: choice.model,
    reason,
    at: now,
    until: cooldownUntil(now, limit && !limit.estimated ? limit.resetsAt : null),
  }

  failed.failures.push(failure)

  const hub = await getAgentByName(host.env.USER_HUB, turn.userId)

  await hub.noteEngineFailure(failure).catch(() => undefined)

  const next = nextEngine({
    candidates: failed.candidates,
    tried: failed.tried,
    failures: failed.failures,
    readiness: failed.readiness,
    now,
  })

  if (!next) return null

  logSwitch(host, turn.threadId, turn.turnId, choice, next.choice, reason)

  return next.choice
}

/** An engine and model with its label, as a switch names it. */
function named(choice: EngineChoice): SwitchedEngine {
  const profile = engineById(choice.engineId)

  return { ...choice, label: profile ? shortLabel(profile) : choice.engineId }
}

/** Logs the chat's divider for a move from one engine to another. */
function logSwitch(
  host: BotHost,
  threadId: number,
  turnId: number,
  from: EngineChoice,
  to: EngineChoice,
  reason: EngineSwitchReason,
): void {
  append(host, threadId, turnId, {
    type: "engine_switch",
    from: named(from),
    to: named(to),
    reason,
  })
}

/** One engine's go at the turn: `bot` carries that engine and model. */
async function runOn(setup: TurnSetup, bot: Bot, profile: EngineProfile): Promise<Attempt> {
  const { host, turn, hub } = setup
  const { threadId, turnId, background } = turn

  turn.skillsRead = profile.protocol === "acp" ? null : new Set()

  // The engine's key belongs to this user and this engine, not to the prompt, so it is fetched
  // while the context is built rather than in front of the request. A CLI turn signs in its own
  // way and asks for no key.
  const keyLookup =
    profile.protocol === "acp" || profile.keyProvider === null
      ? null
      : setup.engineKeyOf(profile.keyProvider).then(
          (key) => ({ key, failure: null }),
          (cause: unknown) => ({ key: null, failure: cause }),
        )

  // Near the model's window: older messages become a summary before this turn.
  const compacted = await compactIfNeeded(host, threadId, async () => {
    const facts = await hub.modelFacts({ engineId: bot.engineId, model: bot.model })

    return facts?.context ?? null
  })

  if (profile.protocol === "acp") {
    // Only this engine's reply counts: an engine before it may have said its own limit.
    const startSeq = lastSeqOf(host.storage, threadId)

    turn.stop.signal.throwIfAborted()

    const stopReason = await runCliTurn(setup, bot, profile)

    // The CLI's last words may still wait for the next flush window; this reply is read from
    // the log.
    flushText(host, turnId)

    turn.stop.signal.throwIfAborted()

    // Claude Code reports its plan limit as a short reply rather than an error.
    const reply = threadMessages(host.storage, threadId)
      .flatMap((message) =>
        message.turnId === turnId && message.role === "assistant" && message.firstSeq > startSeq
          ? [message.text]
          : [],
      )
      .join("\n")

    const label = shortLabel(profile)

    return cliAttempt(
      reply,
      label,
      {
        done: () => {
          showPermissionMessages(host, turn)

          append(host, threadId, turnId, { type: "done" })
        },
        limit: (limit) => hitLimit(host, threadId, label, limit),
        edge: () =>
          edgeBlocked(host, { threadId, turnId, background }, { label, subscription: true }, false),
      },
      stopReason,
    )
  }

  const messages = threadMessages(host.storage, threadId)

  // Up to the message being answered: what a failed engine wrote after it (a fallback) is not
  // part of the chat this engine answers.
  const asked = messages.findLastIndex((message) => message.role === "user")

  const history = withTagHint(
    messages.slice(0, asked + 1),
    {
      skills: setup.skills.map((skill) => skill.name),
      servers: setup.apps ? setup.servers : [],
    },
    setup.setupNoteText,
  )

  const side = sideChatContext(host, threadId, turnId)

  // The chat's zone is a local read: it goes out while the prompt is assembled, not before it.
  const timezoneRead = host.storage.get<string>(TIMEZONE_KEY)

  const input = buildContext(bot, history, new Date(), {
    memory: promptMemoryOf(host),
    userMemory: setup.userMemory,
    tools: toolNotes(threadToolEvents(host.storage, threadId)),
    skills: skillIndex(setup.skills),
    compacted,
    timezone: (await timezoneRead) ?? null,
    notes: [side.brief, side.notes, turn.permissionNote].filter(Boolean).join("\n"),
  })

  if (!input) throw new Error("Nothing to answer in this thread")

  const refs = recentAttachments(input.messages, TURN_ATTACHMENTS)

  // models.dev says which models see images; only needed when the turn carries files.
  const factsTable = refs.length > 0 ? await loadModelsDev() : null
  const facts = factsTable ? modelFacts(factsTable, profile.id, bot.model) : null

  const attachments =
    refs.length > 0
      ? await loadAttachments(
          { bucket: host.env.BLOBS, ai: host.env.AI, userId: turn.userId },
          refs,
          attachmentCaps(profile.id, bot.model, facts),
        )
      : undefined

  const request: EngineRequest = {
    model: bot.model,
    input,
    metadata: { userId: turn.userId, botId: String(turn.botId), turnId: String(turnId) },
    tools: [...setup.tools],
    runTool: (call) => runTool(host, turn, call),
    signal: turn.stop.signal,
    // Someone is waiting on a foreground turn: keep it to the time budget.
    budget: !background,
  }

  if (attachments) request.attachments = attachments

  if (profile.keyProvider === "opencode-go" || profile.keyProvider === "opencode-zen") {
    request.sessionId = await sha256Text(`${host.name}:${threadId}`)
  }

  const keyed = keyLookup ? await keyLookup : null

  // A key that could not be read is this attempt's failure, said in the provider's own words.
  if (keyed?.failure) throw keyed.failure

  const key = keyed?.key ?? null

  if (key) {
    request.apiKey = key.apiKey

    if (key.baseUrl) request.baseUrl = key.baseUrl

    if (key.defaultModel) request.defaultModel = key.defaultModel

    if (key.cloudflareGatewayId) request.cloudflareGatewayId = key.cloudflareGatewayId

    host.state.redactions.get(turnId)?.redactor.add([key.apiKey])
  }

  await checkDispatch(host, turn)
  setup.usage.mayHaveRun = true

  const stream = runEngine(profile, { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID }, request)

  return apiAttempt(
    stream,
    { label: shortLabel(profile), subscription: profile.kind === "cli" },
    {
      append: (event) => appendEngineEvent(host, threadId, turnId, event),
      unfinished: (message) =>
        append(host, threadId, turnId, {
          type: "error",
          message: userErrorText({
            kind: "unknown",
            message: `${message}. Try again.`,
            ref: "unknown/engine-stopped",
          }),
        }),
      speak: () => showPermissionMessages(host, turn),
    },
    turn.stop.signal,
  )
}
