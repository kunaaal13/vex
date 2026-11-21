import type { Bot } from "@vex/core/bots/schema"
import type {
  ActionCategory,
  StandingPermission,
  StandingRuleDraft,
} from "@vex/core/protocol/permissions"
import { bindStandingRule } from "@vex/core/rules/bind"
import type { ToolDef } from "@vex/core/tools/schema"
import { errorMessage } from "@vex/core/utils/errors"
import {
  revokeMatchingStandingAllow,
  saveStandingPermission,
} from "@vex/server/chat/standing-permission-store"

/** What applying a rule from a chat did: the rule it saved, or the reason it saved nothing. */
export interface AppliedStandingRule {
  saved: StandingPermission | null
  revoked: StandingPermission[]
  note: string
  /** Why no rule exists, in the person's words, when the wording could not be bound. */
  refused: string | null
}

/** What applying a chat's rule draft needs from the UserHub. */
interface StandingRulesHost {
  storage: DurableObjectStorage
  listBots(): readonly Pick<Bot, "id" | "name">[]
  /** The tools a rule scoped to this bot (or the team, for null) may be bound to. */
  ruleToolsFor(botId: number | null): Promise<ToolDef[]>
  broadcastPermissionsChanged(): void
}

/**
 * Applies a standing rule grant or revocation parsed from a chat message by `botId`'s chat: a
 * revocation turns off (or narrows) the rules it names; a grant is saved only once its words bind
 * to something the gate can check, else the chat hears why in the same words.
 */
export async function applyStandingRuleDraft(
  host: StandingRulesHost,
  botId: number,
  draft: StandingRuleDraft,
): Promise<AppliedStandingRule> {
  const bots = host.listBots()

  const namedTarget = draft.botName
    ? bots.find((candidate) => candidate.name.toLowerCase() === draft.botName?.toLowerCase())
    : undefined
  const targetBotId = draft.scope === "bot" ? (namedTarget?.id ?? botId) : null
  const scope = targetBotId === null ? "team" : "bot"

  const tools = await host.ruleToolsFor(targetBotId)

  if (draft.action === "revoke") {
    // A revocation names the same thing the rule did: one tool, one target, or a category.
    const binding = bindStandingRule(draft.policy, { effect: "allow", tools })
    const revoked = revokeMatchingStandingAllow(host.storage, {
      botId: targetBotId ?? botId,
      category: draft.category,
      toolPattern: binding.ok ? binding.toolPattern : null,
      targetGlobs: binding.ok ? binding.targetGlobs : [],
    })

    if (revoked.length > 0) host.broadcastPermissionsChanged()

    return { saved: null, revoked, note: revocationNote(revoked, draft.category), refused: null }
  }

  let saved: StandingPermission

  try {
    saved = saveStandingPermission(
      host.storage,
      {
        scope,
        botId: targetBotId,
        effect: draft.effect,
        policy: draft.policy,
        source: "conversation",
      },
      Date.now(),
      tools,
    )
  } catch (cause) {
    // The rule cannot be bound, so it is not saved and the chat says why in the same words.
    const refused = errorMessage(cause, "The rule could not be saved.")

    return { saved: null, revoked: [], refused, note: `[Rule not saved: ${refused}]` }
  }

  host.broadcastPermissionsChanged()

  const who = scope === "team" ? "everyone on the team" : (namedTarget?.name ?? "this assistant")
  const kindLabel = draft.effect === "deny" ? "never allow" : "allow"

  return {
    saved,
    revoked: [],
    refused: null,
    note: `[Standing permission saved for ${who} (${kindLabel}): "${saved.policy}". Acknowledge this briefly in your reply.]`,
  }
}

/** What a revocation did, in the chat's own words: targets taken out of a rule, or rules turned off. */
function revocationNote(revoked: readonly StandingPermission[], category: ActionCategory): string {
  if (revoked.length === 0) return "[No matching auto-allow rule was active to remove.]"

  const off = revoked.filter((rule) => !rule.enabled).length
  const narrowed = revoked.length - off
  const words = category.replaceAll("_", " ")

  if (off === 0) {
    return `[Standing permission updated: removed that target from ${narrowed} auto-allow rule(s) about ${words}. Acknowledge briefly.]`
  }

  if (narrowed === 0) {
    return `[Standing permission updated: turned off ${off} auto-allow rule(s) matching ${words}. Acknowledge briefly.]`
  }

  return `[Standing permission updated: removed that target from ${narrowed} auto-allow rule(s) about ${words} and turned off ${off}. Acknowledge briefly.]`
}
