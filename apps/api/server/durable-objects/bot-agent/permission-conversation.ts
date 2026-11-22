import { parseBotAgentName } from "@vex/core/auth/access"
import { MAX_MESSAGE_LENGTH } from "@vex/core/chat/events"
import { failureReason } from "@vex/core/chat/tool-calls"
import { readUserError } from "@vex/core/chat/user-errors"
import { PermissionNoticeSubject, permissionNotice } from "@vex/core/notify/push-messages"
import type {
  PendingConsent,
  PendingRuleProposal,
  StandingPermission,
} from "@vex/core/protocol/permissions"
import { sha256Hex } from "@vex/core/rules/context"
import {
  readBareConfirmation,
  replyTarget,
  resolveConversationalMessage,
} from "@vex/core/rules/conversation"
import { isNumber, isString, isUndefined } from "@vex/core/utils/guards"
import { JsonValue } from "@vex/core/utils/json"
import { createConversationClassifier } from "@vex/engines/permission-review"
import {
  discardUndisplayedAsk,
  openPendingConsents,
  openRuleProposals,
  pendingConsentArgs,
  recordDisplayedAsk,
  recordPermissionAudit,
  saveRuleProposal,
  settlePendingConsentsWithArgs,
  settleRuleProposal,
} from "@vex/server/chat/consent-store"
import { threadMessages } from "@vex/server/chat/history-store"
import { getAgentByName } from "agents"

import { append, flushText } from "./conversation/events"
import type { BotHost } from "./host"
import { runTool } from "./tools/dispatch"
import type { TurnTools } from "./types"

/**
 * Resolves incoming foreground user text against open proposal-bound consents and plain-English
 * standing permission grants/revocations before running the model.
 */
export async function resolveConversationalPermissions(
  host: BotHost,
  opts: {
    botId: number
    botName: string
    availableBotNames: readonly string[]
    threadId: number
    turnId: number
    userMessage: string
    standingPermissions: readonly StandingPermission[]
    signal: AbortSignal
  },
): Promise<{
  note: string
  standingChanged: boolean
  /** The calls this reply approved, exactly as they were proposed, for the turn to run. */
  approved: ApprovedCall[]
  /** What the gate did, in one sentence, for a turn that ends without words of its own. */
  gateNote: string | null
}> {
  opts.signal.throwIfAborted()

  const approved: ApprovedCall[] = []
  let gateNote: string | null = null
  const openConsents = openPendingConsents(host.storage, opts.threadId)
  const openProposals = openRuleProposals(host.storage, opts.threadId)
  const notes: string[] = []
  let standingChanged = false
  const owner = parseBotAgentName(host.name)

  // What a reply can commit is decided here, with no model in it: a bare yes or no, read against
  // the one request the assistant's latest message put on screen. The classifier's opinion of the
  // reply is never consulted for a grant, only for proposing a rule.
  const shownMessage = threadMessages(host.storage, opts.threadId).findLast(
    (message) => message.role === "assistant",
  )
  const shownText =
    shownMessage?.status === "error" ? readUserError(shownMessage.text).reply : shownMessage?.text
  const reply = readBareConfirmation(opts.userMessage)
  const target = replyTarget({
    reply,
    shown: shownMessage ? { turnId: shownMessage.turnId, seq: shownMessage.firstSeq } : undefined,
    consents: openConsents.flatMap((consent) => {
      if (reply === "none" || !shownMessage || consent.displayedSeq !== shownMessage.firstSeq)
        return []

      const argsJson = pendingConsentArgs(host.storage, opts.threadId, consent.id)
      const question = consentQuestion(consent, argsJson)

      return argsJson !== null && question === shownText ? [{ ...consent, argsJson }] : []
    }),
    proposals: openProposals.filter((proposal) =>
      shownMessage?.text.includes(ruleQuestion(proposal)),
    ),
  })
  const askedConsent = target.consent
  const askedProposal = target.proposal

  const acceptingRule = reply === "approve" && askedProposal !== undefined

  // A bare yes with nothing it can be about, or a reply that is not a clear yes or no: name what
  // is waiting and stop. Nothing is approved and nothing is guessed.
  if (reply !== "none" && !askedProposal && !askedConsent) {
    if (shownMessage) {
      const [expired] = host.sql`SELECT 1 FROM pending_consents
        WHERE thread_id = ${opts.threadId} AND turn_id = ${shownMessage.turnId}
          AND displayed_seq = ${shownMessage.firstSeq} AND status = 'expired'
        UNION ALL SELECT 1 FROM pending_rule_proposals
        WHERE thread_id = ${opts.threadId} AND turn_id = ${shownMessage.turnId}
          AND displayed_seq = ${shownMessage.firstSeq} AND status = 'expired'
        LIMIT 1`

      if (expired) {
        return {
          note: "[The last permission request expired. This reply approved nothing.]",
          gateNote: "The permission request expired. Ask for it again.",
          standingChanged,
          approved,
        }
      }
    }

    const waiting = [
      ...openConsents.map((row) => `a one-time "${row.summary}"`),
      ...openProposals.map((row) => `the rule "${row.draft.policy}"`),
    ]

    // A request is still open, so the chat says what the answer did: a bare yes that approved
    // nothing must not read as one that did. With nothing waiting, a bare yes or no is ordinary
    // conversation and the gate stays quiet.
    if (waiting.length > 0) {
      gateNote = `That reply did not approve anything. Still waiting: ${waiting.join("; ")}.`
    }

    notes.push(
      waiting.length > 0
        ? `[That reply could not be tied to a proposal. Still waiting: ${waiting.join("; ")}. Ask which single one they mean, in one line, and approve nothing yet.]`
        : "[Nothing is waiting for approval. If the owner is asking for a standing rule, say what you would save and ask them to confirm it.]",
    )

    return { note: notes.join("\n"), standingChanged, approved, gateNote }
  }

  if (acceptingRule) {
    const proposal = askedProposal

    if (proposal && owner) {
      const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

      opts.signal.throwIfAborted()

      const applied = await hub.applyStandingRuleDraft({
        botId: opts.botId,
        draft: proposal.draft,
      })

      // Settle only once the rule exists, so a failed save cannot leave an accepted proposal with
      // no rule behind it. A rule whose words bind to no action is not saved at all.
      settleRuleProposal(host.storage, {
        id: proposal.id,
        status: applied.saved ? "accepted" : "declined",
      })

      standingChanged = Boolean(applied.saved || applied.revoked.length > 0)
      notes.push(applied.note)

      if (applied.refused) gateNote = `The rule was not saved: ${applied.refused}`

      if (applied.saved) {
        gateNote = "Permission rule saved."

        recordPermissionAudit(host.storage, {
          threadId: opts.threadId,
          turnId: opts.turnId,
          toolName: "standing-rule",
          category: proposal.draft.category,
          summary: `Rule the owner accepted: "${proposal.draft.policy}"`,
          verdict: "allow",
          reason: "Saved after the owner accepted the rule this chat proposed and displayed.",
          reviewer: "consent",
          basis: {
            kind: "owner-instruction",
            instructionHash: await sha256Hex(opts.userMessage),
            excerpt: opts.userMessage.slice(0, 160),
          },
        })
      }
    }

    return { note: notes.join("\n"), standingChanged, approved, gateNote }
  }

  // The reply carries its approval only to this turn's replay. A failure before the replay
  // leaves a pending request, with no permission any later turn can spend.
  if (askedConsent && reply === "approve") {
    const { argsJson, ...consent } = askedConsent

    approved.push({ consent, argsJson })

    return { note: notes.join("\n"), standingChanged, approved, gateNote }
  }

  // A no settles the one thing that was asked, and nothing else.
  if (reply === "reject" && askedConsent) {
    settlePendingConsentsWithArgs(host.storage, {
      threadId: opts.threadId,
      status: "rejected",
      consentId: askedConsent.id,
    })

    recordPermissionAudit(host.storage, {
      threadId: opts.threadId,
      turnId: opts.turnId,
      toolName: askedConsent.toolName,
      category: askedConsent.category,
      summary: askedConsent.summary,
      verdict: "hard_block",
      reason: "Declined by a reply in this chat.",
      reviewer: "consent",
    })

    gateNote = `Nothing was run. You declined "${askedConsent.summary}".`

    notes.push(
      "[User declined the pending action, and the chat already says so in one sentence. Do not perform it, and do not say it was done.]",
    )

    return { note: notes.join("\n"), standingChanged, approved, gateNote }
  }

  if (reply === "reject" && askedProposal) {
    settleRuleProposal(host.storage, { id: askedProposal.id, status: "declined" })

    recordPermissionAudit(host.storage, {
      threadId: opts.threadId,
      turnId: opts.turnId,
      toolName: "standing-rule",
      category: askedProposal.draft.category,
      summary: `Rule the owner declined: "${askedProposal.draft.policy}"`,
      verdict: "hard_block",
      reason: "Declined by a reply in this chat, so it was not saved.",
      reviewer: "consent",
    })

    gateNote = "You declined the proposed rule."
    notes.push("[The chat already says that the user declined the proposed rule. Do not save it.]")

    return { note: notes.join("\n"), standingChanged, approved, gateNote }
  }

  const classifier = createConversationClassifier({
    engineDeps: { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
  })
  const redactor = host.state.redactions.get(opts.turnId)?.redactor
  const resolution = await resolveConversationalMessage({
    userMessage: opts.userMessage,
    botName: opts.botName,
    availableBotNames: opts.availableBotNames,
    pendingConsents: openConsents,
    pendingRulePolicy: openProposals.length === 1 ? openProposals[0]?.draft.policy : undefined,
    standingPermissions: opts.standingPermissions,
    classifyWithModel: (prompt) => classifier(redactor?.text(prompt) ?? prompt),
  })

  opts.signal.throwIfAborted()

  if (
    resolution.standingRule &&
    resolution.standingRule.effect === "allow" &&
    resolution.standingRule.action === "grant"
  ) {
    // A model may propose a rule. Only the owner's acceptance creates one, so this is a proposal
    // with a deadline, and the assistant asks in the owner's own words.
    saveRuleProposal(host.storage, {
      threadId: opts.threadId,
      turnId: opts.turnId,
      botId: opts.botId,
      draft: resolution.standingRule,
    })

    notes.push(
      "[Vex will show the proposed rule at the end of this reply. It is pending. Do not use it as permission.]",
    )
  } else if (resolution.standingRule) {
    if (owner) {
      const hub = await getAgentByName(host.env.USER_HUB, owner.userId)

      opts.signal.throwIfAborted()

      const applied = await hub.applyStandingRuleDraft({
        botId: opts.botId,
        draft: resolution.standingRule,
      })

      standingChanged = Boolean(applied.saved || applied.revoked.length > 0)
      notes.push(applied.note)
    }
  }

  return { note: notes.join("\n"), standingChanged, approved, gateNote }
}

/** One call a reply approved, kept exactly as it was proposed so it can be run again verbatim. */
export type ApprovedCall = { consent: PendingConsent; argsJson: string }

function plainLine(text: string): string {
  return text.replace(/\s+/gu, " ").replace(/[\\\x60*_[\]{}()<>~|&#]/gu, "\\$&")
}

/** Preserve argument text that can reorder a line or be interpreted as a Markdown placeholder. */
function escapeDisplayControls(text: string): string {
  return text.replaceAll(
    /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ue000-\uf8ff]/gu,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )
}

function consentQuestion(consent: PendingConsent, argsJson: string | null): string | null {
  if (argsJson === null || argsJson.length > MAX_MESSAGE_LENGTH) return null

  const args = storedArgs(argsJson)

  if (isUndefined(args)) return null

  const summary = plainLine(escapeDisplayControls(consent.summary))
  const detail = plainLine(escapeDisplayControls(consent.detail))
  const description = detail && detail !== summary ? `${summary} (${detail})` : summary
  const exact = escapeDisplayControls(
    JSON.stringify({ tool: consent.toolName, arguments: args }, null, 2),
  )
  const question =
    `Permission request: ${description}\n\n~~~json\n${exact}\n~~~\n\n` +
    "Reply yes to run it once, or no to decline."

  return question.length <= MAX_MESSAGE_LENGTH ? question : null
}

function ruleQuestion(proposal: PendingRuleProposal): string {
  const { policy, scope, botName } = proposal.draft
  const appliesTo = scope === "team" ? "every assistant" : plainLine(botName ?? "this assistant")

  return `Permission rule for ${appliesTo}: "${plainLine(policy)}"\n\nReply yes to save it, or no to decline.`
}

function writePermissionMessage(
  host: BotHost,
  { threadId, turnId }: Pick<TurnTools, "threadId" | "turnId">,
  text: string,
) {
  // Unfinished Markdown in the model's reply can hide text in the same bubble.
  flushText(host, turnId)

  const [open] = host.sql`SELECT 1 FROM messages
    WHERE turn_id = ${turnId} AND role = 'assistant' AND status = 'streaming' LIMIT 1`

  if (open) append(host, threadId, turnId, { type: "done" })

  return append(host, threadId, turnId, { type: "text", delta: text })
}

const PermissionNoticeLookup = PermissionNoticeSubject.pick({
  threadId: true,
  requestId: true,
  displayedSeq: true,
})

/** Checks that the permission notice still points to the open request a reply can answer. */
export function hasOpenPermissionRequest(
  host: BotHost,
  input: { threadId: number; requestId: string; displayedSeq: number },
): boolean {
  const { threadId, requestId, displayedSeq } = PermissionNoticeLookup.parse(input)
  const [latest] = host.sql<{ first_seq: number }>`SELECT first_seq FROM messages
    WHERE thread_id = ${threadId} AND role = 'assistant' ORDER BY id DESC LIMIT 1`

  if (latest?.first_seq !== displayedSeq) return false

  const now = Date.now()
  const [open] = host.sql`SELECT 1 FROM pending_consents
    WHERE id = ${requestId} AND thread_id = ${threadId} AND displayed_seq = ${displayedSeq}
      AND status = 'pending' AND expires_at > ${now}
    UNION ALL SELECT 1 FROM pending_rule_proposals
    WHERE id = ${requestId} AND thread_id = ${threadId} AND displayed_seq = ${displayedSeq}
      AND status = 'pending' AND expires_at > ${now}
    LIMIT 1`

  return Boolean(open)
}

/** A separate attention notice covers this turn without copying the full request. */
export function turnDisplayedPermissionRequest(
  host: BotHost,
  threadId: number,
  turnId: number,
): boolean {
  const [shown] = host.sql`SELECT 1 FROM pending_consents
    WHERE thread_id = ${threadId} AND turn_id = ${turnId} AND displayed_seq IS NOT NULL
    UNION ALL SELECT 1 FROM pending_rule_proposals
    WHERE thread_id = ${threadId} AND turn_id = ${turnId} AND displayed_seq IS NOT NULL
    LIMIT 1`

  return Boolean(shown)
}

/** Shows deterministic outcomes and binds any pending question to its own visible message. */
export function showPermissionMessages(host: BotHost, turn: TurnTools): void {
  const { threadId, turnId, gateNote } = turn

  if (gateNote) {
    writePermissionMessage(host, turn, gateNote)
    turn.gateNote = null
  }

  if (turn.stop.signal.aborted || !(turn.askedConsent || turn.permissionNote)) return

  const consents = openPendingConsents(host.storage, threadId).filter(
    (row) => row.turnId === turnId,
  )
  const proposals = openRuleProposals(host.storage, threadId).filter((row) => row.turnId === turnId)
  const pending = [...consents, ...proposals]

  if (pending.length > 1) {
    writePermissionMessage(
      host,
      turn,
      "More than one action needs permission. Ask for one action at a time.",
    )

    return
  }

  const [request] = pending

  if (!request || isNumber(request.displayedSeq)) return

  const redactor = host.state.redactions.get(turnId)?.redactor
  const rawJson =
    "draft" in request
      ? JSON.stringify(request.draft)
      : pendingConsentArgs(host.storage, threadId, request.id)
  const ask = "draft" in request ? ruleQuestion(request) : consentQuestion(request, rawJson)
  const canShow =
    ask &&
    rawJson !== null &&
    redactor &&
    redactor.text(rawJson) === rawJson &&
    redactor.text(ask) === ask
  const record = canShow ? writePermissionMessage(host, turn, ask) : null

  if (record?.event.type !== "text" || record.event.delta !== ask) {
    discardUndisplayedAsk(host.storage, request)
    writePermissionMessage(
      host,
      turn,
      "Vex could not show the full permission request. Ask for a smaller action or leave out secrets.",
    )

    return
  }

  recordDisplayedAsk(host.storage, { threadId, turnId, seq: record.seq })

  const notice = permissionNotice(turn.botName, {
    botId: turn.botId,
    threadId,
    requestId: request.id,
    displayedSeq: record.seq,
  })

  host.waitUntil(
    getAgentByName(host.env.USER_HUB, turn.userId)
      .then((hub) => hub.notify(notice))
      .catch(() => undefined),
  )
}

/** The arguments as stored, or undefined when the row cannot be read back. */
function storedArgs(argsJson: string): JsonValue | undefined {
  try {
    return JsonValue.parse(JSON.parse(argsJson))
  } catch {
    return undefined
  }
}

/**
 * Runs the calls a reply just approved, through the same gate that allowed them, so approving and
 * doing are one step the person can watch. Returns the note the model reads about what happened.
 * A call this chat cannot run is dropped, said out loud, and never left standing as an approval.
 */
export async function runApprovedCalls(
  host: BotHost,
  turn: TurnTools,
  approved: readonly ApprovedCall[],
): Promise<{ note: string; gateNote: string | null }> {
  const said: string[] = []
  const notes: string[] = []

  for (const { consent, argsJson } of approved) {
    const args = storedArgs(argsJson)

    if (!turn.defs.has(consent.toolName) || isUndefined(args)) {
      settlePendingConsentsWithArgs(host.storage, {
        threadId: turn.threadId,
        status: "expired",
        consentId: consent.id,
      })

      recordPermissionAudit(host.storage, {
        threadId: turn.threadId,
        turnId: turn.turnId,
        toolName: consent.toolName,
        category: consent.category,
        summary: consent.summary,
        verdict: "hard_block",
        reason: `Approved, but this chat has no way to run ${consent.toolName}, so nothing ran.`,
        reviewer: "consent",
      })

      said.push(
        `You approved it, but it could not run here, so nothing happened: ${consent.summary}.`,
      )
      notes.push(
        `[The request "${consent.summary}" could not be run in this chat, so it was not done. Say so plainly and stop.]`,
      )

      continue
    }

    const outcome = await runTool(
      host,
      turn,
      { callId: crypto.randomUUID(), name: consent.toolName, input: args },
      consent,
    ).finally(() => {
      settlePendingConsentsWithArgs(host.storage, {
        threadId: turn.threadId,
        status: "expired",
        consentId: consent.id,
      })
    })

    if (outcome.ok) {
      said.push(`You approved it, so it ran: ${consent.summary}.`)
      notes.push(
        `[You already ran "${consent.toolName}" with the arguments the person approved, and it worked. What it reported: ${isString(outcome.output) ? outcome.output.slice(0, 600) : ""} Say in one or two sentences what you did. Do not run it again.]`,
      )

      continue
    }

    const why = outcome.output

    said.push(
      `You approved it. It did not finish: ${failureReason(why) ?? "the tool reported a failure"}.`,
    )
    notes.push(
      `[You ran "${consent.toolName}" with the arguments the person approved and it failed: ${isString(why) ? why.slice(0, 600) : ""} Tell them in one or two sentences what went wrong. Do not run it again.]`,
    )
  }

  return { note: notes.join("\n"), gateNote: said.length > 0 ? said.join(" ") : null }
}
