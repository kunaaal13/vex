import { parseBotAgentName } from "@vex/core/auth/access"
import type { StandingPermission } from "@vex/core/protocol/permissions"
import { sha256Hex } from "@vex/core/rules/context"
import {
  readBareConfirmation,
  replyTarget,
  resolveConversationalMessage,
} from "@vex/core/rules/conversation"
import { createConversationClassifier } from "@vex/engines/permission-review"
import { threadMessages } from "@vex/server/chat/history-store"
import {
  openPendingConsents,
  openRuleProposals,
  recordDisplayedAsk,
  recordPermissionAudit,
  saveRuleProposal,
  settlePendingConsentsWithArgs,
  settleRuleProposal,
} from "@vex/server/chat/permission-store"
import { getAgentByName } from "agents"

import type { BotHost } from "./host"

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
}> {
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

  // Keep the record of what was rendered: this message is the one that displayed the request, so
  // the row names it and a reply from any other message cannot settle it.
  if (shownMessage && (askedConsent || askedProposal)) {
    recordDisplayedAsk(host.storage, {
      threadId: opts.threadId,
      turnId: shownMessage.turnId,
      seq: shownMessage.firstSeq,
    })
  }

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

    return { note: notes.join("\n"), standingChanged }
  }

  if (acceptingRule) {
    const proposal = askedProposal

    if (proposal && owner) {
      const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
      const applied = await hub.applyStandingRuleDraft({
        botId: opts.botId,
        draft: proposal.draft,
      })

      // Settle only once the rule exists, so a failed write cannot leave an accepted proposal
      // with no rule behind it.
      settleRuleProposal(host.storage, { id: proposal.id, status: "accepted" })

      standingChanged = Boolean(applied.saved || applied.revoked.length > 0)
      notes.push(applied.note)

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

    return { note: notes.join("\n"), standingChanged }
  }

  if (askedConsent && reply === "approve") {
    const approved = settlePendingConsentsWithArgs(host.storage, {
      threadId: opts.threadId,
      status: "approved",
      consentId: askedConsent.id,
    })

    for (const entry of approved) {
      notes.push(
        `[Confirmed by user, answering the request shown in message ${entry.consent.displayedSeq ?? "?"}: you have one-time permission for "${entry.consent.summary}". Call tool "${entry.consent.toolName}" with exact arguments ${entry.argsJson} (do not change recipients, amounts, URLs, or commands).]`,
      )

      recordPermissionAudit(host.storage, {
        threadId: opts.threadId,
        turnId: opts.turnId,
        toolName: entry.consent.toolName,
        category: entry.consent.category,
        summary: entry.consent.summary,
        verdict: "allow",
        reason: "Approved by a reply to the message that displayed this request.",
        reviewer: "consent",
        basis: {
          kind: "owner-instruction",
          instructionHash: await sha256Hex(opts.userMessage),
          excerpt: opts.userMessage.slice(0, 160),
        },
      })
    }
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

    notes.push(
      "[User declined the pending action. Do not perform it; acknowledge cleanly or ask how else to help.]",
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

  return {
    note: notes.join("\n"),
    standingChanged,
  }
}
