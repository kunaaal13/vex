import { prepareBotFile } from "@vex/core/attachments/bot-files"
import { prepareView, previewReport } from "@vex/core/attachments/html-view"
import { formatBytes } from "@vex/core/attachments/kinds"
import { isBrowserTool, isHandoffTool } from "@vex/core/browser/browser-catalog"
import type { LogEvent } from "@vex/core/chat/events"
import { loggedInput } from "@vex/core/chat/tool-input"
import { CommitmentReport } from "@vex/core/commitments/schema"
import {
  COMMITMENT_REPORT,
  COMMITMENT_TOOLS,
  commitmentToolCommand,
} from "@vex/core/commitments/tools"
import { DESK_POST, parseDeskPost } from "@vex/core/desk/tools"
import { EFFECT_OF_KIND, isGatewayToolCall, type PermissionAsk } from "@vex/core/engines/acp-events"
import { cliActionClass } from "@vex/core/engines/cli-scope"
import { cliTurnKey } from "@vex/core/engines/delivery"
import type { ToolCallOutcome, ToolCallRequest } from "@vex/core/engines/engine"
import { redactSecrets } from "@vex/core/memory/rules"
import { CONNECT_APP } from "@vex/core/plugins/schema"
import type { PendingConsent } from "@vex/core/protocol/permissions"
import {
  ROUTINE_PROPOSE,
  ROUTINE_REPORT_FAILURE,
  RoutineProposal,
} from "@vex/core/routines/routine-tools"
import { classifyToolCall, isMutatingToolCall } from "@vex/core/rules/classify"
import { deterministicBlock } from "@vex/core/rules/evaluate"
import { SKILL_WRITING_GUIDE } from "@vex/core/skills/bundled-skills"
import { readSkill } from "@vex/core/skills/read"
import { ASK_USER } from "@vex/core/tools/ask-user"
import {
  FILE_CREATE,
  HISTORY_READ,
  HISTORY_SEARCH,
  HTML_PREVIEW,
  RENDER_HTML,
  SKILL_READ,
  SKILL_SAVE,
  TREG_DOMAIN_METRICS,
  USER_MEMORY_WRITE,
} from "@vex/core/tools/builtin-catalog"
import { ENGINE_STATUS, engineStatusText } from "@vex/core/tools/engine-status"
import { callFingerprint, isCycling, isRunaway } from "@vex/core/tools/loop-guard"
import { NOTIFY_ME } from "@vex/core/tools/notify-me"
import { PIN_MESSAGE } from "@vex/core/tools/pin-message"
import {
  prepareReplies,
  prepareShow,
  prepareSkillSuggestion,
  REACT,
  SHOW,
  SKILL_SUGGEST,
  SUGGEST_REPLIES,
} from "@vex/core/tools/reply-tools"
import type { ToolDef } from "@vex/core/tools/schema"
import { LIST_SECRETS, REQUEST_SECRET, SECRET_FETCH } from "@vex/core/tools/secrets"
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, isObject, isString } from "@vex/core/utils/guards"
import { toJsonValue } from "@vex/core/utils/json"
import { isVectorTool } from "@vex/core/vector/tools"
import { putAttachment } from "@vex/server/attachments/store"
import { recordPermissionAudit } from "@vex/server/chat/consent-store"
import {
  HistoryReadInput,
  HistorySearchInput,
  readHistory,
  searchHistory,
} from "@vex/server/chat/history-search"
import { botAuthor } from "@vex/server/memory/history"
import { MEMORY_FILE_LIMIT } from "@vex/server/memory/store"
import { runBuiltin } from "@vex/server/tools/builtin-tools"
import { gatewayCallId, handleGatewayMessage } from "@vex/server/tools/gateway"
import { FundedDomainLookup } from "@vex/server/usage/connector-credit"
import { claimPlatformWebRequest } from "@vex/server/usage/platform-web"
import { runVectorTool } from "@vex/server/vector/run"
import { getAgentByName } from "agents"

import { withAttachmentPins } from "../../attachment-pins"
import type { UserHub } from "../../user-hub"
import { saveRoutine } from "../automation/routines"
import { askBot } from "../collaboration/delegation"
import { append, publicCallId } from "../conversation/events"
import { pinFromTool, reactToUser } from "../conversation/pins"
import type { BotHost } from "../host"
import {
  alternativeGuidanceMessage,
  assertToolTurnActive,
  beginUntrustedRead,
  conversationalAskMessage,
  deskPreApprovalEligible,
  enqueuePermissionCheck,
  evaluateActionPermission,
  refreshStandingPermissions,
  recordAskConsent,
  policyHoldReason,
  recordTurnObservation,
} from "../permissions"
import type { TurnTools } from "../types"
import { vectorDeps } from "../vector"
import { browserArgs, runBrowserTool, runHandoff } from "./browser"
import { connectApp } from "./cards"
import { obsidianPermissionInput, runObsidianTool } from "./obsidian"
import { notifyMe } from "./progress"
import { askUser } from "./questions"
import { listSecretsOutput, requestSecret, runSecretFetch } from "./secrets"
import { dispatchAfterPreparation, toolOutcome } from "./tool-outcome"

/** Tool calls: rules and cards, then running each built-in, MCP or gateway call. */

/**
 * One MCP JSON-RPC message from `/gw/mcp`, for a turn the caller's token names. The entry has
 * verified the token; the turn must still be running here. Returns the JSON response, or null
 * for a notification. DO RPC only.
 */
export async function gatewayRequest(
  host: BotHost,
  turnId: number,
  body: string,
): Promise<string | null> {
  const turn = host.state.running.get(turnId)

  if (!turn) {
    return JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32_000, message: "That turn is not running" },
    })
  }

  let message: unknown

  try {
    message = JSON.parse(body)
  } catch {
    return JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32_700, message: "Parse error" },
    })
  }

  const response = await handleGatewayMessage(message, {
    tools: [...turn.defs.values()],
    callTool: async (name, args, requestId) => {
      const callId = await gatewayCallId(turnId, requestId, name, args)
      const earlier = turn.gatewayCalls.get(callId)

      if (earlier) return earlier

      const call = runTool(host, turn, { callId, name, input: toJsonValue(args) })

      turn.gatewayCalls.set(callId, call)

      return call
    },
  })

  return response ? JSON.stringify(response) : null
}

/** Runs an allowed call where its tool lives. */
export async function dispatch(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
  def: ToolDef,
): Promise<ToolCallOutcome> {
  const signal = turn.stop.signal
  let hubStub: Promise<DurableObjectStub<UserHub>> | null = null
  const prepareHub = () => (hubStub ??= getAgentByName(host.env.USER_HUB, turn.userId))
  const withHub = <Result>(
    start: (hub: Awaited<ReturnType<typeof prepareHub>>) => Promise<Result>,
  ) => dispatchAfterPreparation(signal, prepareHub, start)

  if (def.name === TREG_DOMAIN_METRICS.name && def.origin.kind === "builtin") {
    const request = FundedDomainLookup.safeParse({
      domain: isObject(call.input) ? call.input.domain : null,
      botId: turn.botId,
      turnId: turn.turnId,
      callId: call.callId,
    })

    if (!request.success)
      return { ok: false, output: "Provide one public domain, such as example.com." }

    return withHub((hub) => hub.lookupFundedDomain(request.data))
  }

  if (def.origin.kind === "mcp") {
    const { serverId, toolName } = def.origin
    const result = await withHub((hub) =>
      hub.callMcpTool(turn.botId, {
        serverId,
        toolName,
        argsJson: JSON.stringify(call.input ?? {}),
      }),
    )

    return { ok: !result.isError, output: result.text }
  }

  if (def.name === DESK_POST.name) {
    const card = parseDeskPost(call.input)

    if ("error" in card) return { ok: false, output: card.error }

    const unknown = card.actions.find((action) => action.tool && !turn.defs.has(action.tool))

    if (unknown?.tool) {
      return {
        ok: false,
        output: `No tool named ${unknown.tool} for the action "${unknown.label}". Name one of your tools, or leave tool out.`,
      }
    }

    const redactor = host.state.redactions.get(turn.turnId)?.redactor
    const cardJson = JSON.stringify(card)

    if (redactor && redactor.text(cardJson) !== cardJson)
      return { ok: false, output: "Cannot safely show this card." }

    return withHub((hub) =>
      hub.botDeskPost({
        botId: turn.botId,
        threadId: turn.threadId,
        turnId: turn.turnId,
        callId: publicCallId(host, turn.turnId, call.callId),
        card,
      }),
    )
  }

  if (def.name === COMMITMENT_REPORT.name) {
    if (!turn.checkId) return { ok: false, output: "No commitment check is running." }

    const report = CommitmentReport.parse(call.input)
    const redactor = host.state.redactions.get(turn.turnId)?.redactor
    const reportJson = JSON.stringify(report)

    if (redactor && redactor.text(reportJson) !== reportJson)
      return { ok: false, output: "Cannot safely save this report." }

    host.sql`UPDATE commitment_turns SET report = ${JSON.stringify(report)}
      WHERE check_id = ${turn.checkId} AND report IS NULL`

    return { ok: true, output: "Reported. The hub applies it if the commitment has not changed." }
  }

  if (COMMITMENT_TOOLS.some((tool) => tool.name === def.name)) {
    const command = commitmentToolCommand(def.name, call.input)
    const redactor = host.state.redactions.get(turn.turnId)?.redactor
    const commandJson = JSON.stringify(command)

    if (redactor && redactor.text(commandJson) !== commandJson)
      return { ok: false, output: "Cannot safely save this commitment." }

    const output = await withHub((hub) =>
      hub.botCommitment({
        actor: {
          botId: turn.botId,
          threadId: turn.threadId,
          turnId: turn.turnId,
          callId: publicCallId(host, turn.turnId, call.callId),
        },
        command,
      }),
    )

    return { ok: true, output }
  }

  if (def.name === SKILL_READ.name) {
    const name = hasKey(call.input, "name") && isString(call.input.name) ? call.input.name : ""
    const path = hasKey(call.input, "file") && isString(call.input.file) ? call.input.file : ""
    const skill = turn.skills.get(name)

    if (!skill) {
      return {
        ok: false,
        output: `No skill named ${name}. Yours: ${[...turn.skills.keys()].join(", ")}`,
      }
    }

    turn.skillsRead?.add(name)

    return readSkill(skill, path)
  }

  if (def.name === SKILL_SAVE.name) {
    const markdown =
      hasKey(call.input, "markdown") && isString(call.input.markdown) ? call.input.markdown : ""

    // Skills are drafted by the guide: an API bot reads it first (a CLI bot has it as a file).
    if (
      turn.skills.has(SKILL_WRITING_GUIDE) &&
      turn.skillsRead &&
      !turn.skillsRead.has(SKILL_WRITING_GUIDE)
    ) {
      return {
        ok: false,
        output: `Load the ${SKILL_WRITING_GUIDE} skill with skill_read first, draft the skill by it, then save.`,
      }
    }

    return withHub(async (hub) => {
      const saved = await hub.saveSkill({ markdown })

      if (signal.aborted)
        return {
          ok: false,
          output: `Saved the skill ${saved.name}, but stopped before assigning it. Do not save it again.`,
        }

      await hub.giveSkillToBot(turn.botId, saved.id)

      return { ok: true, output: `Saved the skill ${saved.name} and gave it to this bot.` }
    })
  }

  if (def.name === "message_bot") return askBot(host, turn, call)

  if (def.name === NOTIFY_ME.name) return notifyMe(host, turn, call)

  if (def.name === ENGINE_STATUS.name) {
    return withHub(async (hub) => {
      const bot = await hub.getBot(turn.botId)

      if (!bot) return { ok: false, output: "This bot no longer exists." }

      signal.throwIfAborted()
      const main = { engineId: bot.engineId, model: bot.model }
      const output = engineStatusText(
        await hub.engineStatus(),
        { main, fallbacks: bot.fallbacks },
        Date.now(),
      )

      return { ok: true, output }
    })
  }

  if (def.name === ROUTINE_REPORT_FAILURE.name) {
    // The routine reads the reason from this call when the run ends (`runTurnFacts`).
    return { ok: true, output: "Recorded: this run counts as failed. Reply in one line." }
  }

  if (def.name === ROUTINE_PROPOSE.name) {
    // Only the advertised fields: a bot cannot slip in a watch command or URL the user never saw.
    const proposal = RoutineProposal.safeParse(call.input)

    if (!proposal.success) {
      return {
        ok: false,
        output: `Not a valid routine: ${proposal.error.issues[0]?.message ?? "check the fields"}`,
      }
    }

    const routine = await saveRoutine(host, proposal.data)

    return {
      ok: true,
      output: `Created the routine "${routine.name}"; its first run is ${routine.nextAt ? new Date(routine.nextAt).toISOString() : "not scheduled"}. It runs in its own chat.`,
    }
  }

  if (isVectorTool(def.name)) {
    const result = await runVectorTool(vectorDeps(host, turn.userId, signal), def.name, call.input)

    // Open pages show the new or changed bots, rooms and skills without a reload.
    if (def.effect !== "read") {
      await withHub((hub) => hub.announceSetupChange()).catch((cause: unknown) => {
        // Stop can skip the notification without changing an already-settled tool result.
        if (!signal.aborted || cause !== signal.reason) throw cause
      })
    }

    return result
  }

  if (def.name === FILE_CREATE.name) {
    const prepared = prepareBotFile(call.input)

    if ("error" in prepared) return { ok: false, output: prepared.error }

    const ref = await putAttachment(host.env.BLOBS, turn.userId, prepared.file)

    return {
      ok: true,
      output: `Shared ${ref.name} (${formatBytes(ref.size)}); the user sees it in the chat with a download button.`,
      files: [ref],
    }
  }

  if (def.name === HTML_PREVIEW.name) {
    // The same checks render_html makes come first, so the bot fixes those before a desktop round trip.
    const html = isObject(call.input) && isString(call.input.html) ? call.input.html : ""
    const prepared = prepareView({ title: "Preview", html })

    if ("error" in prepared) return { ok: false, output: prepared.error }

    try {
      const preview = await host.env.RUNNER_HUB.getByName(turn.userId).previewView({
        html,
        appearance: "light",
      })

      return { ok: true, output: previewReport(preview) }
    } catch (cause) {
      return {
        ok: false,
        output: `Could not check the view: ${errorMessage(cause, "the check failed")}. If the view's own script is at fault (an endless loop), fix it; otherwise show it with render_html without checking.`,
      }
    }
  }

  if (def.name === RENDER_HTML.name) {
    const prepared = prepareView(call.input)

    if ("error" in prepared) return { ok: false, output: prepared.error }

    return {
      ok: true,
      output: `"${prepared.view.title}" is showing to the user in the chat, under this call. Don't mention or describe it; reply with only what it doesn't already show.`,
      view: prepared.view,
    }
  }

  if (def.name === SHOW.name) {
    const prepared = prepareShow(call.input)

    if ("error" in prepared) return { ok: false, output: prepared.error }

    return {
      ok: true,
      output: `Showing ${prepared.blocks.length} block(s) to the user in the chat, under this call.`,
      blocks: prepared.blocks,
    }
  }

  if (def.name === SUGGEST_REPLIES.name) {
    const prepared = prepareReplies(call.input)

    if ("error" in prepared) return { ok: false, output: prepared.error }

    return {
      ok: true,
      output: "The replies show under your reply once it finishes; the user may tap one.",
      replies: prepared.replies,
    }
  }

  if (def.name === REACT.name) return reactToUser(host, turn, call)

  if (def.name === PIN_MESSAGE.name) return pinFromTool(host, turn, call)

  if (def.name === SKILL_SUGGEST.name) {
    const prepared = prepareSkillSuggestion(call.input)

    if ("error" in prepared) return { ok: false, output: prepared.error }

    return {
      ok: true,
      output: `The user sees a Save as skill button for ${prepared.skill.name}; nothing is saved unless they press it. Do not mention it in your reply.`,
      skill: prepared.skill,
    }
  }

  if (def.name === USER_MEMORY_WRITE.name) {
    const content =
      hasKey(call.input, "content") && isString(call.input.content) ? call.input.content : ""

    await withHub((hub) =>
      hub.botWriteUserMemory({
        body: redactSecrets(content).slice(0, MEMORY_FILE_LIMIT),
        botId: turn.botId,
        threadId: turn.threadId,
        turnId: turn.turnId,
      }),
    )

    return { ok: true, output: "Saved USER.md; every bot of this user sees it from now on." }
  }

  if (isBrowserTool(def.name))
    return runBrowserTool(host, turn.threadId, def.name, browserArgs(call.input))

  if (def.name === SECRET_FETCH.name) return runSecretFetch(host, turn, call)

  if (def.name === LIST_SECRETS.name) return listSecretsOutput(host)

  if (def.name === HISTORY_SEARCH.name) {
    return { ok: true, output: searchHistory(host.storage, HistorySearchInput.parse(call.input)) }
  }

  if (def.name === HISTORY_READ.name) {
    return { ok: true, output: readHistory(host.storage, HistoryReadInput.parse(call.input)) }
  }

  if (def.actionClass === "obsidian") return runObsidianTool(host, turn, call)

  return runBuiltin(
    host.storage,
    def.name,
    call.input,
    Date.now(),
    botAuthor({ botId: turn.botId, threadId: turn.threadId, turnId: turn.turnId }),
    // Memory writes wait for the turn to finish (`settleMemory`).
    turn.turnId,
    {
      tinyfish: host.env.TINYFISH_API_KEY,
      exa: host.env.EXA_API_KEY,
      signal: turn.stop.signal,
      reserve: (request) => claimPlatformWebRequest(host.env, turn.userId, request, Date.now()),
    },
  )
}

/** Every tool call of a turn: log it, apply the rules (maybe asking first), run it, log the result. */
export async function runTool(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
  approvedConsent?: PendingConsent,
): Promise<ToolCallOutcome> {
  const def = turn.defs.get(call.name)
  const { threadId, turnId } = turn

  append(host, threadId, turnId, {
    type: "tool_start",
    callId: call.callId,
    name: call.name,
    input: loggedInput(call.name, call.input),
  })

  const finish = (outcome: ToolCallOutcome): Promise<ToolCallOutcome> =>
    withAttachmentPins(host.env, turn.userId, outcome.files ?? [], async (files) => {
      const end: Extract<LogEvent, { type: "tool_end" }> = {
        type: "tool_end",
        callId: call.callId,
        output: outcome.output,
        ok: outcome.ok,
      }

      if (files.length) end.files = files

      if (outcome.view) end.view = outcome.view

      if (outcome.blocks) end.blocks = outcome.blocks

      if (outcome.replies) end.replies = outcome.replies

      if (outcome.skill) end.skill = outcome.skill

      if (outcome.reaction) end.reaction = outcome.reaction

      if (outcome.roleChange) end.roleChange = outcome.roleChange

      append(host, threadId, turnId, end)

      const redactor = host.state.redactions.get(turnId)?.redactor

      const result = files.length ? { ...outcome, files } : outcome

      return redactor ? { ...result, output: redactor.text(result.output) } : result
    })

  // Before any effect (a handoff, question or secret card included): a stopped turn does nothing.
  if (turn.stop.signal.aborted)
    return finish({ ok: false, output: "This turn was stopped and can no longer use tools." })

  if (!def) return finish({ ok: false, output: `Unknown tool ${call.name}` })

  const redactor = host.state.redactions.get(turnId)?.redactor

  if (redactor && redactor.text(def.name) !== def.name)
    return finish({ ok: false, output: "Cannot safely show this tool." })

  // A model can be handed an endpoint that echoes its key back into the arguments; nothing this
  // turn does needs to send a credential anywhere, so such a call never runs.
  const callJson = JSON.stringify(call.input)

  if (redactor && redactor.text(callJson) !== callJson)
    return finish({ ok: false, output: "Cannot send a credential through a tool call." })

  const fingerprint = callFingerprint(call.name, call.input)

  if (isRunaway(turn.calls, fingerprint)) {
    return finish({ ok: false, output: "Stopped: the same call was repeated too many times" })
  }

  if (isCycling(turn.calls, fingerprint)) {
    return finish({
      ok: false,
      output:
        "Stopped: the same steps keep repeating in a loop. Try a different approach or tell the user what is blocking you.",
    })
  }

  turn.calls.push(fingerprint)

  const outcome = await toolOutcome(async () => {
    if (turn.readOnly) {
      // A connector's published read hint cannot override the actual action and arguments.
      if (isMutatingToolCall(def, call.input)) {
        return {
          ok: false,
          output: turn.checkId
            ? "A commitment check only reads and reports. Call commitment_report with what you found."
            : "This turn only reads. Answer in words instead.",
        }
      }
    }

    // Handing the tab over is the user's own act, so its card replaces any permission prompt.
    if (isHandoffTool(def.name)) return runHandoff(host, turn, call, def)

    // A question is the user's own act too.
    if (def.name === ASK_USER.name) return askUser(host, turn, call)

    if (def.name === CONNECT_APP.name) return connectApp(host, turn, call)

    // The masked card is the user's own act too.
    if (def.name === REQUEST_SECRET.name) {
      return requestSecret(host, turn, call).catch((cause: unknown) => ({
        ok: false,
        output: errorMessage(cause, "Could not ask for the secret"),
      }))
    }

    const permissionInput =
      def.actionClass === "obsidian" ? await obsidianPermissionInput(host, turn, call) : call.input

    // The user tapped this Desk action after seeing its draft: one call runs without re-asking, but
    // only for a benign category. Destructive, financial, publishing and external-send drafts are
    // re-evaluated: seeing a draft is not the same as approving the exact arguments.
    const preApproved =
      !approvedConsent &&
      turn.preApproved === def.name &&
      deskPreApprovalEligible(def, permissionInput)

    // The tap covers one call, whichever path the call takes next.
    if (turn.preApproved === def.name) turn.preApproved = null

    const readHold: { release: (() => void) | null } = { release: null }

    if (preApproved) {
      const blockedReply = await enqueuePermissionCheck(turn, def.effect !== "read", async () => {
        assertToolTurnActive(turn)
        await refreshStandingPermissions(turn)
        assertToolTurnActive(turn)

        // A Desk tap skips the ask, never the deterministic boundary or the audit trail.
        const held = policyHoldReason(turn, { def, input: permissionInput })

        if (held) {
          const heldDescriptor = classifyToolCall(def, permissionInput)

          recordPermissionAudit(host.storage, {
            threadId: turn.threadId,
            turnId: turn.turnId,
            toolName: def.name,
            category: heldDescriptor.category,
            summary: heldDescriptor.summary,
            verdict: "hard_block",
            reason: held.reason,
            reviewer: held.reviewer,
          })

          return { ok: false, output: `Blocked: ${held.reason}` }
        }

        const blocked = deterministicBlock({
          def,
          input: permissionInput,
          standingPermissions: turn.standingPermissions,
          botId: turn.botId,
        })

        if (blocked) {
          const descriptor = classifyToolCall(def, permissionInput)

          recordPermissionAudit(host.storage, {
            threadId: turn.threadId,
            turnId: turn.turnId,
            toolName: def.name,
            category: descriptor.category,
            summary: descriptor.summary,
            verdict: "hard_block",
            reason: blocked.reason,
            reviewer: "invariant",
          })

          return { ok: false, output: `Blocked: ${blocked.reason}` }
        }

        const descriptor = classifyToolCall(def, permissionInput)

        recordPermissionAudit(host.storage, {
          threadId: turn.threadId,
          turnId: turn.turnId,
          toolName: def.name,
          category: descriptor.category,
          summary: descriptor.summary,
          verdict: "allow",
          reason: "Confirmed by the user on a Desk draft.",
          reviewer: "desk",
          basis: {
            kind: "classifier",
            reason: `safe ${descriptor.category.replaceAll("_", " ")} opened from a Desk draft by the owner`,
          },
        })
        readHold.release = beginUntrustedRead(turn, def)

        return null
      })

      if (blockedReply) return blockedReply
    }

    if (!preApproved) {
      const blockedReply = await enqueuePermissionCheck(turn, def.effect !== "read", async () => {
        if (turn.declined.has(def.actionClass)) {
          return { ok: false, output: "Action blocked for this turn." }
        }

        if (turn.askedConsent && def.effect !== "read") {
          return {
            ok: false,
            output:
              "Already paused waiting for user confirmation. Ask the user plainly right now and wait for their reply.",
          }
        }

        const evaluation = await evaluateActionPermission(host, turn, {
          def,
          input: permissionInput,
          approvedConsent,
        })

        assertToolTurnActive(turn)

        if (evaluation.verdict === "ask") {
          if (approvedConsent) return { ok: false, output: evaluation.reason }

          const consent = recordAskConsent(host, turn, evaluation, {
            toolName: def.name,
            actionClass: def.actionClass,
            input: call.input,
          })

          return { ok: false, output: conversationalAskMessage(evaluation, consent) }
        }

        if (evaluation.verdict === "deny_with_alternative") {
          turn.denialsThisTurn += 1

          return { ok: false, output: alternativeGuidanceMessage(evaluation) }
        }

        if (evaluation.verdict === "hard_block") {
          turn.declined.add(def.actionClass)

          return { ok: false, output: `Blocked: ${evaluation.reason}` }
        }

        // Allowed: hold the read slot until dispatch settles, inside the lock, so a later mutating
        // call cannot evaluate before this read's output is visible in the turn.
        readHold.release = beginUntrustedRead(turn, def)

        return null
      })

      if (blockedReply) return blockedReply
    }

    // Stopped by the user, Steer, or a disabled account: no more effects may leave this turn.
    if (turn.stop.signal.aborted) {
      readHold.release?.()

      return { ok: false, output: "This turn was stopped and can no longer use tools." }
    }

    try {
      const dispatched = await dispatch(host, turn, call, def)

      // Reviewer context reads this, so a secret the chat masks must be masked here too.
      recordTurnObservation(
        turn,
        def,
        redactor ? redactor.text(dispatched.output) : dispatched.output,
      )

      return dispatched
    } finally {
      readHold.release?.()
    }
  })

  return finish(outcome)
}

/** A CLI agent's own permission ask (edit, run a command, …): evaluated automatically with full context. */
export async function cliPermission(
  host: BotHost,
  turn: TurnTools,
  ask: PermissionAsk,
): Promise<boolean> {
  if (turn.stop.signal.aborted) return false

  const inputJson = toJsonValue(ask.input)
  const binding = { kind: ask.kind, scope: ask.scope, files: ask.diffs.map((diff) => diff.path) }
  const redactor = host.state.redactions.get(turn.turnId)?.redactor
  const reviewJson = JSON.stringify({ title: ask.title, input: inputJson, binding })

  if (redactor && redactor.text(reviewJson) !== reviewJson) {
    host.waitUntil(steerDenialReason(host, turn, "Blocked: this request contains a secret."))

    return false
  }

  // Vex's own tools get evaluated at the gateway; the CLI's ask would double-gate them. Require a
  // non-mutating ask for a tool this turn actually offers: a free-form title proves nothing.
  const gatewayTool = isGatewayToolCall(ask.title)
    ? ask.title.replace(/^mcp\.kriyabot\.|^mcp__kriyabot__/u, "")
    : null

  if (gatewayTool && ask.kind === "other" && turn.defs.has(gatewayTool)) return true

  const def: ToolDef = {
    name: ask.title,
    description: ask.title,
    inputSchema: {},
    effect: EFFECT_OF_KIND[ask.kind],
    // Exact command or file scope keeps standing checks and audits transparent.
    actionClass: cliActionClass(ask.kind, ask.scope),
    origin: { kind: "builtin" },
  }

  // A read-only turn (a commitment check, a guest's second opinion) may only read; the CLI's own
  // edits, commands and mode switches (leaving plan mode) are refused.
  if (turn.readOnly && (def.effect !== "read" || ask.kind === "switch_mode")) return false

  return enqueuePermissionCheck(turn, def.effect !== "read", async () => {
    if (turn.declined.has(def.actionClass)) return false

    if (turn.askedConsent && def.effect !== "read") return false

    const evaluation = await evaluateActionPermission(host, turn, {
      def,
      input: inputJson,
      cli: { kind: ask.kind, scope: ask.scope },
      binding,
    }).catch((cause: unknown) => {
      if (turn.stop.signal.aborted) return null

      throw cause
    })

    if (!evaluation || turn.stop.signal.aborted) return false

    if (evaluation.verdict === "allow") return true

    if (evaluation.verdict === "deny_with_alternative") {
      turn.denialsThisTurn += 1
      host.waitUntil(steerDenialReason(host, turn, alternativeGuidanceMessage(evaluation)))

      return false
    }

    turn.declined.add(def.actionClass)
    host.waitUntil(steerDenialReason(host, turn, `Blocked: ${evaluation.reason}`))

    return false
  })
}

/** How long a denial's reason waits behind the rejection before it is steered into the CLI. */
const DENIAL_STEER_DELAY_MS = 500

/**
 * Sends a denial's reason into the running CLI turn through ACP's steering extension. A CLI or
 * runner that cannot take it mid-turn just goes without; the card and the log keep the words.
 */
async function steerDenialReason(host: BotHost, turn: TurnTools, text: string): Promise<void> {
  const key = cliTurnKey(turn.botId, turn.turnId)

  const cli = turn.cli

  if (!cli || turn.stop.signal.aborted) return

  // The rejection travels back as this RPC's return; a moment's wait lets it reach the CLI first,
  // so the words arrive as a reply to the denial rather than while it still waits on the ask.
  await new Promise((resolve) => setTimeout(resolve, DENIAL_STEER_DELAY_MS))

  if (turn.stop.signal.aborted || turn.cli !== cli) return

  const steered =
    cli === "runner"
      ? host.env.RUNNER_HUB.getByName(turn.userId).steerTurn(key, text)
      : host.env.SANDBOX.getByName(turn.userId).steerTurn(key, text)

  await steered.catch(() => undefined)
}
