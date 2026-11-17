import type { ChatMessage } from "@vex/core/chat/messages"

interface ChatDestination {
  id: number
}

interface ChatDraftCommands {
  create: () => Promise<ChatDestination>
  /** Branches the current source chat through this turn. */
  branch: (throughTurnId: number) => Promise<ChatDestination>
  saveDraft: (threadId: number, text: string) => void
}

/** Prepares destination drafts before the page navigates; failed creation leaves drafts alone. */
export function createChatDrafts(commands: ChatDraftCommands) {
  return {
    async startFresh(text: string): Promise<ChatDestination> {
      const destination = await commands.create()

      commands.saveDraft(destination.id, text)

      return destination
    },
    async edit(
      message: Pick<ChatMessage, "turnId" | "text">,
      firstTurnId: number | undefined,
      hasEarlier: boolean,
    ): Promise<ChatDestination> {
      // The first turn has nothing before it to branch from: a new chat is the same cut.
      const destination =
        message.turnId === firstTurnId && !hasEarlier
          ? await commands.create()
          : await commands.branch(message.turnId - 1)

      commands.saveDraft(destination.id, message.text)

      return destination
    },
  }
}
