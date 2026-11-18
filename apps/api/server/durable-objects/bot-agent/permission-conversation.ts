import { parseBotAgentName } from "@vex/core/auth/access"
import { failureReason } from "@vex/core/chat/tool-calls"
import type { PendingConsent, StandingPermission } from "@vex/core/protocol/permissions"
import { sha256Hex } from "@vex/core/rules/context"
import {
  readBareConfirmation,
  replyTarget,
  resolveConversationalMessage,
} from "@vex/core/rules/conversation"
import { isString } from "@vex/core/utils/guards"
import { JsonValue } from "@vex/core/utils/json"
import { createConversationClassifier } from "@vex/engines/permission-review"
import { threadMessages } from "@vex/server/chat/history-store"
import {
  openPendingConsents,
  openRuleProposals,
  recordPermissionAudit,
  saveRuleProposal,
  settlePendingConsentsWithArgs,
  settleRuleProposal,
} from "@vex/server/chat/permission-store"
import { getAgentByName } from "agents"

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
  },
): Promise<{
  note: string
  standingChanged: boolean
  /** The calls this reply approved, exactly as they were proposed, for the turn to run. */
  approved: ApprovedCall[]
  /** What the gate did, in one sentence, for a turn that ends without words of its own. */
  gateNote: string | null
}> {
  const approved: ApprovedCall[] = []
  let gateNote: string | null = null
  const openConsents = openPendingConsents(host.storage, opts.threadId)
  const openProposals = openRuleProposals(host.storage, opts.threadId)
  const classifier = createConversationClassifier({
    engineDeps: { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
  })
  const resolution = await resolveConversationalMessage({
    userMessage: opts.userMessage,
    botName: opts.botName,
    availableBotNames: opts.availableBotNames,
    pendingConsents: openConsents,
    pendingRulePolicy: openProposals.length === 1 ? openProposals[0]?.draft.policy : undefined,
    standingPermissions: opts.standingPermissions,
    classifyWithModel: classifier,
  })

  const notes: string[] = []
  let standingChanged = false
  const owner = parseBotAgentName(host.name)

  // What a reply can commit is decided here, with no model in it: a bare yes or no, read against
  // the one request the assistant's latest message put on screen. The classifier's opinion of the
  // reply is never consulted for a grant, only for proposing a rule.
  const shownMessage = threadMessages(host.storage, opts.threadId).findLast(
    (message) => message.role === "assistant",
  )
  const reply = readBareConfirmation(opts.userMessage)
  const target = replyTarget({
    reply,
    shown: shownMessage ? { turnId: shownMessage.turnId, seq: shownMessage.firstSeq } : undefined,
    consents: openConsents,
    proposals: openProposals,
  })
  const askedConsent = target.consent
  const askedProposal = target.proposal

  const acceptingRule = reply === "approve" && askedProposal !== undefined

  // A bare yes with nothing it can be about, or a reply that is not a clear yes or no: name what
  // is waiting and stop. Nothing is approved and nothing is guessed.
  if (reply !== "none" && !acceptingRule && !askedConsent) {
    const waiting = [
      ...openConsents.map((row) => `a one-time "${row.summary}"`),
      ...openProposals.map((row) => `the rule "${row.draft.policy}"`),
    ]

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

  // A yes marks the request approved and hands it to the turn to run. Nothing is recorded as
  // granted here: the gate records the allow when the call actually runs, so an approval that
  // never reaches its action leaves no claim in the history and says so in the chat.
  if (askedConsent && reply === "approve") {
    approved.push(
      ...settlePendingConsentsWithArgs(host.storage, {
        threadId: opts.threadId,
        status: "approved",
        consentId: askedConsent.id,
      }),
    )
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

    notes.push("[User declined the proposed rule. It was not saved. Acknowledge briefly.]")
  }

  if (
    resolution.standingRule &&
    resolution.standingRule.effect === "allow" &&
    resolution.standingRule.action === "grant"
  ) {
    // A model may propose a rule. Only the owner's acceptance creates one, so this is a proposal
    // with a deadline, and the assistant asks in the owner's own words.
    const proposal = saveRuleProposal(host.storage, {
      threadId: opts.threadId,
      turnId: opts.turnId,
      botId: opts.botId,
      draft: resolution.standingRule,
    })

    notes.push(
      `[This is a proposed rule, not a saved one. Show it to the owner in their own words and ask once whether to save it: "${proposal.draft.policy}"${proposal.draft.scope === "bot" ? ` for ${proposal.draft.botName ?? opts.botName}` : " for every assistant"}. Do not act as if it is saved, and do not use it as permission until they accept.]`,
    )
  } else if (resolution.standingRule) {
    if (owner) {
      const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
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

/** The arguments as stored, or null when the row cannot be read back. */
function storedArgs(argsJson: string): JsonValue | null {
  try {
    return JsonValue.parse(JSON.parse(argsJson))
  } catch {
    return null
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

    if (!turn.defs.has(consent.toolName) || args === null) {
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

    const outcome = await runTool(host, turn, {
      callId: crypto.randomUUID(),
      name: consent.toolName,
      input: args,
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
