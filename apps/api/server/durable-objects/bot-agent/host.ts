import type { CardDecision } from "@vex/core/chat/events"
import type { SecretRedactor } from "@vex/core/vault/redact"
import type { BrowserTabs } from "@vex/server/browser/browser-tabs"
import { type ScreenFrame } from "@vex/server/browser/browser-tabs"
import type { RoutineLimitRetryPayload } from "@vex/server/routines/routine-store"
import type { Agent } from "agents"

import type { EdgeRetryPayload } from "./execution/edge-retry"
import type { PendingClosure } from "./execution/turn-finalization"
import type { BackgroundTurn, BackgroundTurnInput, GuestEngine, TurnTools } from "./types"

/**
 * What the BotAgent's parts work with: the Durable Object's storage, env and Agent helpers, and the
 * in-memory state shared across a bot's turns. The class builds one per instance; area modules take
 * it as their first argument instead of reaching into the class.
 */

export interface BotState {
  /** Desk actions' tools waiting for their chat's next foreground turn (`deskRun`), by thread. */
  deskAllows: Map<string, string>
  /** Commitment checks waiting for their chat's next background turn (`runCommitmentCheck`). */
  checkTurns: Map<number, string>
  /**
   * Second opinions this bot answers as a guest, by its chat (`guestOpinion`): the turn there is
   * read-only and runs on this engine and model when set, else the bot's own.
   */
  guestTurns: Map<number, GuestEngine>
  /** Approval cards a running turn is waiting on, by card id. Lost on restart; see `onStart`. */
  waiting: Map<string, (decision: CardDecision, reason?: string, reply?: string) => void>
  /** Turns running right now, by turn id: the gateway serves tools only to these. */
  running: Map<number, TurnTools>
  /** Abort handles for admitted turns, including turns that are still setting up. */
  turnStops: Map<number, AbortController>
  /** This bot's browser tabs, one per chat; opened by the first browser tool call. */
  browserTabs: BrowserTabs | undefined
  /** Chat handoffs that still own a recording or a native Live View session. */
  browserHandoffs: Set<number>
  /** A memory review is running; another waits for the next threshold. */
  reviewing: boolean
  /** The automatic weekly check-in attempt shared by concurrent sends to this bot. */
  vectorCheckInPending: Promise<void> | undefined
  /** A pending inbox push to the UserHub. */
  inboxTimer: ReturnType<typeof setTimeout> | null
  /** Threads whose queue waits for the user (after Stop or a failed turn). In memory only. */
  pausedQueues: Set<number>
  /** In-flight steer dispatches, by thread. Their replay holds survive a restart in SQLite. */
  pendingSteers: Set<number>
  /** Linked deliveries currently routing from this bot. */
  routingDeliveries: Set<string>
  /** Latest pending UserHub link-index write for each chat. */
  linkIndexWrites: Map<number, Promise<void>>
  /** Latest pending project or runner settings write for each chat. */
  placementWrites: Map<number, Promise<void>>
  /** Failed durable finalizations. Only explicit queue resume retries these exact closures. */
  pendingClosures: Map<number, PendingClosure>
  /** Per chat: when its last screen frame went out, and the newest one waiting for the next slot. */
  screens: Map<
    number,
    { sentAt: number; pending: ScreenFrame; timer: ReturnType<typeof setTimeout> | null }
  >
  /** When each chat's last `notify_me` push went out, for its rate limit. In memory only. */
  progressPushes: Map<number, number>
  /** Reasoning text held back per turn so a burst of tiny deltas becomes one log row. */
  reasoning: Map<number, { threadId: number; delta: string }>
  /** Reply text held back per turn, for the same reason: one log row per flush window. */
  text: Map<number, { threadId: number; delta: string }>
  /** Per running turn: the secret values it knows, hidden in everything it logs. */
  redactions: Map<number, TurnRedaction>
}

/** A running turn's redactor, with its chat so held-back text can be written on its own. */
export interface TurnRedaction {
  threadId: number
  redactor: SecretRedactor
  /** Opaque ids prevent tool or card identifiers from exposing a secret. */
  ids: Map<string, string>
}

/** The BotAgent methods its modules schedule by name, each with the payload it takes. */
export interface ScheduledPayloads {
  runRoutine: { id: number; at: number }
  runRoutineAfterLimit: RoutineLimitRetryPayload
  expireCard: { cardId: string }
  remindCard: { cardId: string }
  resumeAfterLimit: { threadId: number; resetsAt: number }
  retryEdgeBlock: EdgeRetryPayload
  runBotRequest: { id: string }
  expireDelegation: { taskId: string }
  relayDelegations: { turnId: number }
  runSecondOpinion: { id: number }
  expireSideChat: { threadId: number }
}

/** The BotAgent methods its modules schedule by name; each takes the payload it was given. */
export type ScheduledCallback = keyof ScheduledPayloads

/** The Durable Object's capabilities an area module needs. */
export interface BotHost {
  /** The instance name, `<userId>:<botId>`. */
  readonly name: string
  readonly env: Env
  readonly storage: DurableObjectStorage
  readonly state: BotState
  sql: Agent<Env>["sql"]
  /** Runs one of the class's scheduled callbacks later (`ScheduledCallback`), with its payload. */
  schedule<Callback extends ScheduledCallback>(
    when: Date | number,
    callback: Callback,
    payload: ScheduledPayloads[Callback],
  ): Promise<void>
  broadcast: Agent<Env>["broadcast"]
  getConnections: Agent<Env>["getConnections"]
  waitUntil(promise: Promise<unknown>): void
  /**
   * The turn engine (`turns.ts`, `queue.ts`), wired by the class, so modules below it start turns
   * without importing it: imports only go one way. `runTurn` answers the user's own chat turn,
   * then sends its notice (`chatTurn`).
   */
  runTurn(threadId: number, turnId: number, queued?: boolean): Promise<void>
  backgroundTurn(input: BackgroundTurnInput): Promise<BackgroundTurn>
  drainQueue(threadId: number): Promise<void>
}

/** The state a new BotAgent starts with. */
export function initialState(): BotState {
  return {
    deskAllows: new Map<string, string>(),
    checkTurns: new Map<number, string>(),
    guestTurns: new Map<number, GuestEngine>(),
    waiting: new Map<string, (decision: CardDecision, reason?: string, reply?: string) => void>(),
    running: new Map<number, TurnTools>(),
    turnStops: new Map<number, AbortController>(),
    browserTabs: undefined,
    browserHandoffs: new Set<number>(),
    reviewing: false,
    vectorCheckInPending: undefined,
    inboxTimer: null,
    pausedQueues: new Set<number>(),
    pendingSteers: new Set<number>(),
    pendingClosures: new Map<number, PendingClosure>(),
    routingDeliveries: new Set<string>(),
    linkIndexWrites: new Map<number, Promise<void>>(),
    placementWrites: new Map<number, Promise<void>>(),
    screens: new Map<
      number,
      { sentAt: number; pending: ScreenFrame; timer: ReturnType<typeof setTimeout> | null }
    >(),
    reasoning: new Map<number, { threadId: number; delta: string }>(),
    text: new Map<number, { threadId: number; delta: string }>(),
    redactions: new Map<number, TurnRedaction>(),
    progressPushes: new Map<number, number>(),
  }
}
