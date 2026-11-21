import type { AttachmentRef } from "@vex/core/attachments/schema"
import type { MessageOrigin } from "@vex/core/chat/provenance"
import type { ToolCallOutcome } from "@vex/core/engines/engine"
import type { PermissionBasis, StandingPermission } from "@vex/core/protocol/permissions"
import type { SkillDoc } from "@vex/core/skills/skill-md"
import type { ToolDef } from "@vex/core/tools/schema"

/** Shapes the BotAgent's parts pass around: a running turn's tools and a background turn's result. */

/** What one running turn needs to execute tools. */
/**
 * How a background turn went: it ran (with its own turn id and reply), the chat already had a turn
 * going, or this client id had already started a turn (a replayed alarm or a resent request).
 */
export type BackgroundTurn =
  | { status: "ran"; turnId: number; reply: string }
  | { status: "stop_unconfirmed"; reply: string }
  | { status: "busy" }
  | { status: "duplicate" }

export interface TurnTools {
  threadId: number
  turnId: number
  botId: number
  botName: string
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
  /** Action classes declined or hard-blocked this turn, so the agent moves on cleanly. */
  declined: Set<string>
  /** Trusted initial user text that started this foreground turn, or empty in a background run. */
  trustedPrompt: string
  /** Untrusted external observations captured earlier in this turn (MCP, browser, web, email). */
  untrustedObservations: string[]
  /** Active standing permissions for the user's team and this bot. */
  standingPermissions: readonly StandingPermission[]
  /** The standing rules could not be read, so anything that changes state is refused. */
  policyUnavailable: boolean
  loadStanding?: () => Promise<{ rules: StandingPermission[]; ok: boolean }>
  /** Action classes an older saved rule blocks; enforced until those rows are migrated. */
  legacyDenied: Set<string>
  /** Action classes an older saved rule allows; a citable basis, not a pre-gate shortcut. */
  legacyAllowed: string[]
  /** Recoverable denials issued this turn, capped by `MAX_DENIALS_PER_TURN`. */
  denialsThisTurn: number
  /** Whether a paired local runner advertises the `guard` capability. */
  runnerCanGuard: boolean
  /** The user's own TypeSafe key, resolved at turn start; null uses the platform budget. */
  byokTypeSafeKey: string | null
  /** A reviewer lookup failed, so "no reviewer" cannot be read as "nothing to review with". */
  reviewerLookupFailed: boolean
  /** Set once the turn paused to ask the user for conversational consent. */
  askedConsent: boolean
  /** Serializes permission checks within one turn so parallel tool calls never race. */
  evalLock: Promise<void>
  /** In-flight untrusted reads awaited before any mutating action evaluates. */
  pendingReads: Set<Promise<void>>
  /** Same-turn standing-allow approvals, keyed by proposal, holding the observation count. */
  turnRuleAllows: Map<string, { observations: number; basis?: PermissionBasis | undefined }>
  /** Plain-English note about a consent or standing-rule change handled at turn start. */
  permissionNote: string
  /**
   * What the gate did in this turn, in one sentence for the chat (an approval that ran, a request
   * the person declined). Said before the reply closes; cleared once it has been said.
   */
  gateNote: string | null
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
  /** Who wrote `text`, recorded on its `user_msg` so the permission gate knows what to trust. */
  origin: MessageOrigin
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
  /**
   * A second opinion this bot gives as a guest: the turn is read-only and runs on this engine and
   * model, or on the bot's own when null. Absent for every other turn.
   */
  guest?: GuestEngine
  /** The commitment check this turn runs: read-only, and it reports with `commitment_report`. */
  checkId?: string
}

/** How `runTurn` runs one admitted turn; every field is fixed when the turn is admitted. */
export interface TurnMode {
  /** Nobody is waiting (a routine): asks become blocks except reads. */
  background?: boolean
  /** How many bots deep this turn is. */
  hops?: number
  /** The message waited in the queue, so a bare "yes" may predate the question it seems to answer. */
  queued?: boolean
  /** A second opinion given as a guest (see `BackgroundTurnInput.guest`). */
  guest?: GuestEngine
  /** The commitment check this background turn runs. */
  checkId?: string | null
}
