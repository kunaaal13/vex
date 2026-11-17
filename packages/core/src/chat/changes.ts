import type { ChangedFile } from "@vex/core/protocol/engine-event"
import type { EventRecord } from "@vex/core/protocol/event-log"
import { isUndefined } from "@vex/core/shared/guards"

/**
 * What each CLI turn changed in the bot's folder, as the chat shows it: the projection of
 * `changes` events (their patches load on demand). Pure; browser-side.
 */
export interface ChangesView {
  /** The event's seq, to load its patches (`changesPatch`). */
  seq: number
  turnId: number
  files: ChangedFile[]
  /** Everything the chat has changed so far, from its first turn. */
  chatFiles: ChangedFile[]
  truncated: boolean
  /** The folder as it was before this turn is kept, so its changes can be reverted. */
  revertable: boolean
}

/** Whether a turn from `fromTurnId` on changed files that "Revert files" can put back. */
export function canRevertFrom(changes: readonly ChangesView[], fromTurnId: number): boolean {
  return changes.some((entry) => entry.turnId >= fromTurnId && entry.revertable)
}

/** Folds a `changes` event in; one per turn, the newest report wins. */
export function reduceChanges(
  changes: readonly ChangesView[],
  record: EventRecord,
): readonly ChangesView[] {
  const { event } = record

  if (event.type !== "changes") return changes

  const view: ChangesView = {
    seq: record.seq,
    turnId: record.turnId,
    files: event.files,
    chatFiles: event.chatFiles,
    truncated: event.truncated === true,
    revertable: !isUndefined(event.turnRef),
  }

  const index = changes.findIndex((entry) => entry.turnId === record.turnId)

  return index < 0 ? [...changes, view] : changes.with(index, view)
}

/** Lines added and removed across `files`. */
export function totalStat(files: readonly ChangedFile[]): { added: number; removed: number } {
  const total = { added: 0, removed: 0 }

  for (const file of files) {
    total.added += file.added
    total.removed += file.removed
  }

  return total
}
