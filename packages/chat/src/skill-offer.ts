import type { ToolCallView } from "./tool-calls"
import type { TurnTime } from "./turn-times"

/** Tool calls a finished turn needs before it looks like a workflow worth keeping. */
export const SKILL_OFFER_MIN_CALLS = 3

/** What "Save as skill" asks the bot, as the user's message. */
export const SAVE_AS_SKILL_PROMPT = [
  "Save what you just did as a skill with skill_save, so you can repeat it.",
  "Write the steps in order, the decisions you made and why, what the result should look like, and where to ask me first.",
  "Turn names, dates and values that change each time into inputs. Leave out anything secret.",
].join(" ")

const isSkillSave = (name: string) => name === "skill_save" || name.endsWith("__skill_save")

/**
 * The turn to offer "Save as skill" under, or null: the newest turn, finished well, that made at
 * least `SKILL_OFFER_MIN_CALLS` tool calls and did not already save a skill.
 */
export function skillOfferTurn(
  times: readonly TurnTime[],
  calls: readonly ToolCallView[],
): number | null {
  const last = times.at(-1)

  if (!last || last.endedAt === null || last.failed) return null

  const own = calls.filter((call) => call.turnId === last.turnId)

  if (own.length < SKILL_OFFER_MIN_CALLS || own.some((call) => isSkillSave(call.name))) return null

  return last.turnId
}
