import type { InboxItem } from "@vex/core/protocol/inbox"

type BotActivity =
  | "idle"
  | "listening"
  | "searching"
  | "working"
  | "speaking"
  | "thinking"
  | "error"
  | "happy"
  | "sleeping"

/** What a bot's turn is doing right now, as a chat or room sees it. */
export interface TurnSnapshot {
  /** A turn is running. */
  busy: boolean
  /** The turn waits on the user: an approval or question card is open. */
  waiting: boolean
  /** The tool the running turn is using now, by name, or null; ignored when not busy. */
  runningTool: string | null
  /** The reply is being written. */
  streaming: boolean
  /** The last reply failed. */
  failed: boolean
  /** A turn finished well a moment ago. */
  justFinished: boolean
  /** The bot is paused (its background work is skipped). */
  paused: boolean
}

/** Tools that look things up: web search and fetch, file and code search. */
const LOOKUP_TOOL = /search|fetch|grep|glob|find|browse|lookup|query/i

/**
 * The face a bot shows for its turn: waiting on you, searching or working with a tool, writing,
 * thinking, a failed reply, a short cheer after a good one, asleep while paused, else idle.
 */
export function faceState(turn: TurnSnapshot): BotActivity {
  if (turn.waiting) return "listening"

  if (turn.busy && turn.runningTool !== null)
    return LOOKUP_TOOL.test(turn.runningTool) ? "searching" : "working"

  if (turn.streaming) return "speaking"

  if (turn.busy) return "thinking"

  if (turn.failed) return "error"

  if (turn.justFinished) return "happy"

  return turn.paused ? "sleeping" : "idle"
}

/**
 * A bot's face in the sidebar, from its Inbox items: listening while a card waits on the user,
 * what its running turn is doing, an error after a failed reply, a cheer while a new reply is
 * unread, asleep while paused, else idle.
 */
export function rosterFace(
  items: readonly InboxItem[],
  botId: number,
  paused: boolean,
): BotActivity {
  const mine = items.filter((item) => item.botId === botId)
  const work = mine.find((item) => item.kind === "working")

  return faceState({
    busy: work !== undefined,
    waiting: mine.some((item) => item.kind === "card"),
    runningTool: work?.activity?.tool ?? null,
    streaming: work?.activity?.phase === "writing",
    failed: mine.some((item) => item.kind === "failed"),
    justFinished: mine.some((item) => item.kind === "unread"),
    paused,
  })
}
