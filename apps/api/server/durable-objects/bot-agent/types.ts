import type { ToolCallOutcome } from "@vex/core/engines/engine"
import type { AttachmentRef } from "@vex/core/protocol/attachments"
import type { ToolDef } from "@vex/core/protocol/tool-catalog"
import type { SkillDoc } from "@vex/core/skills/skill-md"

/** Shapes the BotAgent's parts pass around: a running turn's tools and a background turn's result. */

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
  /** `turnApprovalKey`s the user allowed for this turn on a card: later calls skip the card. */
  allowedThisTurn: Set<string>
  /** Gateway calls by stable call id, so a resent `tools/call` shares the first run's result. */
  gatewayCalls: Map<string, Promise<ToolCallOutcome>>
  /** Aborted by Stop (or Steer): ends the engine call; a CLI turn is also cancelled where it runs. */
  stop: AbortController
  /** Where a CLI turn runs, so Stop reaches it; null for API engines. */
  cli: "sandbox" | "runner" | null
  /** When this turn last logged anything, for the delegation watch. */
  lastActivity: number
  /** The type of the last event this turn logged, so the Inbox hears when it starts writing. */
  lastEventType: string | null
  /** Vector only: the [Setup] note added after the message being answered; empty for other bots. */
  setupNote: string
  /** A Desk action's tool: allowed once this turn without a card (the user saw its draft). */
  preApproved: string | null
  /** The commitment check this turn runs: it may only read and `commitment_report`. */
  checkId: string | null
  /** Only reads run: a commitment check, or a second opinion this bot gives as a guest. */
  readOnly: boolean
}

/** The engine and model a guest turn runs on instead of the bot's own; null keeps its own. */
export type GuestEngine = { engineId: string; model: string } | null

/** What a background turn starts from: the chat, its message and how its result is reported. */
export type BackgroundTurnInput = {
  threadId: number
  text: string
  clientId: string
  label: string
  /** Skip the push when the reply says nothing worth telling (a quiet check-in). */
  quiet?: (reply: string) => boolean
  /** False for turns whose result the hub reports itself (commitment checks): no reply push. */
  notify?: boolean
  /** A failed run is told by the caller's own needs-you card (a routine's): no reply push then. */
  reportsFailure?: boolean
  /** Bots deep, when another bot asked. */
  hops?: number
  /** Someone can answer approval cards (a room): asks open cards instead of being blocked. */
  interactive?: boolean
  /** Work another bot or a room is waiting on: stopped if it goes quiet, then tried once more. */
  watched?: boolean
  /** Files that came with the message (a room's), already checked against R2. */
  attachments?: readonly AttachmentRef[]
}
