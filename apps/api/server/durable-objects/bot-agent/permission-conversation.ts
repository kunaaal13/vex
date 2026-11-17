import { parseBotAgentName } from "@vex/core/auth/access"
import type { StandingPermission } from "@vex/core/protocol/permissions"
import { sha256Hex } from "@vex/core/rules/context"
import { conversationalCommit, resolveConversationalMessage } from "@vex/core/rules/conversation"
import { createConversationClassifier } from "@vex/engines/permission-review"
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

  // A reply may accept a rule a previous turn proposed, but only when exactly one thing is
  // waiting: one open consent for this chat, or one proposed rule. Anything else asks again.
  const owner = parseBotAgentName(host.name)
  const commit = conversationalCommit({
    pendingAction: resolution.pendingAction,
    openConsents: openConsents.length,
    openProposals: openProposals.length,
  })
  const acceptingRule = commit === "rule"

  // Not a grant, and not a guess: name exactly what is waiting and stop here.
  if (commit === "ask") {
    const waiting = [
      ...openConsents.map((row) => `a one-time "${row.summary}"`),
      ...openProposals.map((row) => `the rule "${row.draft.policy}"`),
    ]

    notes.push(
      `[More than one thing is waiting on the owner: ${waiting.join("; ")}. Approve nothing yet. Name each in one line and ask which single one they mean.]`,
    )

    return { note: notes.join("\n"), standingChanged }
  }

  if (acceptingRule) {
    const proposal = openProposals[0]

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
        reason: "Saved after the owner accepted the rule this chat proposed.",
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

  if (openConsents.length > 0 && resolution.pendingAction !== "none") {
    if (resolution.pendingAction === "approve") {
      const target = openConsents[0]

      if (!target || openConsents.length > 1) {
        notes.push(
          "[Several actions are waiting for confirmation. Do not approve any of them silently: name each one briefly and ask which single action to run.]",
        )
      } else {
        const approved = settlePendingConsentsWithArgs(host.storage, {
          threadId: opts.threadId,
          status: "approved",
          consentId: target.id,
        })

        for (const entry of approved) {
          notes.push(
            `[Confirmed by user: you have one-time permission for "${entry.consent.summary}". Call tool "${entry.consent.toolName}" with exact arguments ${entry.argsJson} (do not change recipients, amounts, URLs, or commands).]`,
          )

          recordPermissionAudit(host.storage, {
            threadId: opts.threadId,
            turnId: opts.turnId,
            toolName: entry.consent.toolName,
            category: entry.consent.category,
            summary: entry.consent.summary,
            verdict: "allow",
            reason: "Approved by a reply in this chat, bound to this proposal.",
            reviewer: "consent",
            basis: {
              kind: "owner-instruction",
              instructionHash: await sha256Hex(opts.userMessage),
              excerpt: opts.userMessage.slice(0, 160),
            },
          })
        }
      }
    } else if (resolution.pendingAction === "reject") {
      settlePendingConsentsWithArgs(host.storage, {
        threadId: opts.threadId,
        status: "rejected",
      })
      notes.push(
        "[User declined the pending action. Do not perform it; acknowledge cleanly or ask how else to help.]",
      )
    } else if (resolution.pendingAction === "modify") {
      settlePendingConsentsWithArgs(host.storage, {
        threadId: opts.threadId,
        status: "rejected",
      })
      notes.push(
        "[User adjusted or moved on from the previous proposed action. Do not reuse the old parameters; re-check any updated details cleanly.]",
      )
    }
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
