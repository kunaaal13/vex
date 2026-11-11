/** Shapes the BotAgent's parts pass around: a running turn's tools and a background turn's result. */

import type { ToolCallOutcome } from "@kriyabot/engines/engine"
import type { ToolDef } from "@kriyabot/protocol/tool-catalog"
import type { SkillDoc } from "@kriyabot/skills/skill-md"

/** What one running turn needs to execute tools. */
/**
 * How a background turn went: it ran (with its own turn id and reply), the chat already had a turn
 * going, or this client id had already started a turn (a replayed alarm or a resent request).
 */
export type BackgroundTurn =
  | { status: "ran"; turnId: number; reply: string }
  | { status: "busy" }
  | { status: "duplicate" }

export interface TurnTools {
  threadId: number
  turnId: number
  botId: number
  userId: string
  defs: ReadonlyMap<string, ToolDef>
  /** The bot's skills this turn, by name, for `skill_read` and the CLI's skill files. */
  skills: ReadonlyMap<string, SkillDoc>
  /** How many bots deep this turn is (0 for the user's own message), for `message_bot`'s cap. */
  hops: number
  /** Skills loaded with `skill_read` this turn. CLI engines load skills from files, untracked. */
  skillsRead: Set<string> | null
  background: boolean
  /** Fingerprints of this turn's calls, for the loop guard. */
  calls: string[]
  /** Action classes the user declined this turn: later calls skip the card and are declined. */
  declined: Set<string>
  /** Gateway calls by stable call id, so a resent `tools/call` shares the first run's result. */
  gatewayCalls: Map<string, Promise<ToolCallOutcome>>
  /** Aborted by Stop (or Steer): ends the engine call; a CLI turn is also cancelled where it runs. */
  stop: AbortController
  /** Where a CLI turn runs, so Stop reaches it; null for API engines. */
  cli: "sandbox" | "runner" | null
  /** When this turn last logged anything, for the delegation watch. */
  lastActivity: number
  /** Karta only: the [Setup] note added after the message being answered; empty for other bots. */
  setupNote: string
  /** A Desk action's tool: allowed once this turn without a card (the user saw its draft). */
  preApproved: string | null
  /** The commitment check this turn runs: it may only read and `commitment_report`. */
  checkId: string | null
}
