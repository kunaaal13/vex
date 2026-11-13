import { useEffect } from "react"

import { showingChat } from "@/shared/lib/notifications"

/** Marks this chat as the one on screen while mounted, so its turn notices stay quiet in front. */
export function useShowingChat(botId: number, threadId: number): void {
  useEffect(() => showingChat({ botId, threadId }), [botId, threadId])
}
