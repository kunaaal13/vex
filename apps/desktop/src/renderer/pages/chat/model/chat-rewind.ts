import type { ChatMessage } from "@vex/core/chat/messages"

/** A branch or an edit that drops turns which changed the bot's files. */
export type Rewind = { kind: "edit"; message: ChatMessage } | { kind: "branch"; turnId: number }

interface RewindCommands {
  revertFiles: (fromTurnId: number) => Promise<void>
  /** Dispatches the separately reported branch/edit mutation, without waiting for it. */
  rewind: (next: Rewind) => void
}

/** The first turn a rewind drops: an edit drops its own turn, a branch the ones after it. */
export function droppedFrom(rewind: Rewind): number {
  return rewind.kind === "edit" ? rewind.message.turnId : rewind.turnId + 1
}

/** Reverts files before dispatching a rewind; a failed revert leaves the chat where it is. */
export async function revertBeforeRewind(next: Rewind, commands: RewindCommands): Promise<void> {
  await commands.revertFiles(droppedFrom(next))
  commands.rewind(next)
}
