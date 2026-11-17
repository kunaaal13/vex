import type { QuickReplies, SkillSuggestion } from "@vex/core/protocol/reply-blocks"

import type { ToolCallView } from "./tool-calls"
import type { TurnTime } from "./turn-times"

/** What the newest turn offers under its reply: replies to tap and a skill to save. */
export interface TurnOffers {
  turnId: number
  /** The bot's `suggest_replies`, the last call's if it made several; null when none. */
  replies: QuickReplies | null
  /** The bot's `skill_suggest`, unless the turn already saved a skill; null when none. */
  skill: SkillSuggestion | null
}

const isSkillSave = (name: string) => name === "skill_save" || name.endsWith("__skill_save")

/**
 * The offers under the newest turn, or null: only a turn that finished cleanly offers anything,
 * and a newer turn (the user sent something) takes them away. Pure.
 */
export function latestTurnOffers(
  times: readonly TurnTime[],
  calls: readonly ToolCallView[],
): TurnOffers | null {
  const last = times.at(-1)

  if (!last || last.endedAt === null || last.failed) return null

  let replies: QuickReplies | null = null
  let skill: SkillSuggestion | null = null
  let saved = false

  for (const call of calls) {
    if (call.turnId !== last.turnId) continue

    if (isSkillSave(call.name)) saved = true

    if (call.status !== "ok") continue

    if (call.replies) replies = call.replies

    if (call.skill) skill = call.skill
  }

  const offered = saved ? null : skill

  if (!replies && !offered) return null

  return { turnId: last.turnId, replies, skill: offered }
}
