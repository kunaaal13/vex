import { z } from "zod"

import { FileDiff } from "../engines/events"
import { EventRecord } from "./events"
import { Seq, ThreadId, TurnId } from "./ids"

/**
 * Replay the thread's events after `fromSeq`, then stream live ones. `fromSeq` 0 opens the chat:
 * only its latest turns come back (`ThreadReplay.window`), and `history` pages older ones.
 */
export const SubscribeInput = z.object({
  threadId: ThreadId,
  fromSeq: z.int().nonnegative(),
})

export type SubscribeInput = z.infer<typeof SubscribeInput>

/** Which turns a page of history holds: every turn from `fromTurn` on (0: from the first). */
export const ThreadWindow = z.object({
  fromTurn: z.int().nonnegative(),
  /** Older turns exist before `fromTurn`. */
  hasEarlier: z.boolean(),
})

export type ThreadWindow = z.infer<typeof ThreadWindow>

/**
 * What `subscribe` returns. `events` are compacted for the browser (text runs merged, superseded
 * reasoning and gauges dropped, tool bodies clipped), so `cursor`, the newest seq they cover, is
 * what the next resume sends as `fromSeq`. `window` is set when `fromSeq` was 0.
 */
export const ThreadReplay = z.object({
  events: z.array(EventRecord),
  cursor: z.int().nonnegative(),
  window: ThreadWindow.nullable(),
})

export type ThreadReplay = z.infer<typeof ThreadReplay>

/** Load the turns before `beforeTurn` (a page's `fromTurn`), a window's worth. */
export const HistoryInput = z.object({ threadId: ThreadId, beforeTurn: TurnId })

export type HistoryInput = z.infer<typeof HistoryInput>

/** Older turns of a chat, compacted like a replay; fold them before the ones already shown. */
export const HistoryPage = ThreadWindow.extend({ events: z.array(EventRecord) })

export type HistoryPage = z.infer<typeof HistoryPage>

/** Load a window of turns after a historical turn. */
export const HistoryAfterInput = z.object({ threadId: ThreadId, afterTurn: TurnId })

export type HistoryAfterInput = z.infer<typeof HistoryAfterInput>

/** Newer turns of a chat, compacted like a replay. */
export const HistoryAfterPage = z.object({
  events: z.array(EventRecord),
  throughTurn: TurnId,
  hasLater: z.boolean(),
})

export type HistoryAfterPage = z.infer<typeof HistoryAfterPage>

/** One tool call's whole input and result, for a chip whose event carried only previews. */
export const ToolCallInput = z.object({
  threadId: ThreadId,
  turnId: TurnId,
  callId: z.string().min(1).max(200),
})

export type ToolCallInput = z.infer<typeof ToolCallInput>

/** The patches of one `changes` event, by its seq: the turn's and the chat's so far. */
export const ChangesPatchInput = z.object({ seq: Seq })

export type ChangesPatchInput = z.infer<typeof ChangesPatchInput>

export const ChangesPatch = z.object({ patch: z.string(), chatPatch: z.string() })

export type ChangesPatch = z.infer<typeof ChangesPatch>

/** A tool call's input and result as text (capped); `output` is null while it runs. */
export const ToolCallDetail = z.object({
  input: z.string(),
  output: z.string().nullable(),
  /** Both sides of every file it changed, whole: the events only carry a preview. */
  diffs: z.array(FileDiff).optional(),
})

export type ToolCallDetail = z.infer<typeof ToolCallDetail>
