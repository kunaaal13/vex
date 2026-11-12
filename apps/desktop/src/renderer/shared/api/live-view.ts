import { useCallback } from "react"

import { useBotCommands } from "@/shared/hooks/use-bot-commands"

/** Gets a Live View link to a chat's browser tab, for the user to take it over (handoff cards). */
export function useLiveView(botId: number): (threadId: number) => Promise<string> {
  const bot = useBotCommands(botId)

  return useCallback(
    async (threadId: number) => {
      const view = await bot.call<{ url: string }>("liveView", [{ threadId }])

      return view.url
    },
    [bot],
  )
}
