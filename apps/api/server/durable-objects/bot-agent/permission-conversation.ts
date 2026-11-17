import { parseBotAgentName } from "@vex/core/auth/access"
import type { StandingPermission } from "@vex/core/protocol/permissions"
import { resolveConversationalMessage } from "@vex/core/rules/conversation"
import { createConversationClassifier } from "@vex/engines/permission-review"
import {
  openPendingConsents,
  settlePendingConsentsWithArgs,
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
    userMessage: string
    standingPermissions: readonly StandingPermission[]
  },
): Promise<{
  note: string
  standingChanged: boolean
}> {
  const openConsents = openPendingConsents(host.storage, opts.threadId)
  const classifier = createConversationClassifier({
    engineDeps: { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
  })
  const resolution = await resolveConversationalMessage({
    userMessage: opts.userMessage,
    botName: opts.botName,
    availableBotNames: opts.availableBotNames,
    pendingConsents: openConsents,
    standingPermissions: opts.standingPermissions,
    classifyWithModel: classifier,
  })

  const notes: string[] = []
  let standingChanged = false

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

  if (resolution.standingRule) {
    const owner = parseBotAgentName(host.name)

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
