import { type BrowserScreen, ServerMessage } from "@kriyabot/protocol/bot-socket"
import { useAgent } from "agents/react"
import { useState } from "react"

/** A chat's live browser tab (the Agent's screen): the newest frame, or null when no tab is open. */
export function useAgentScreen(userId: string, botId: number, threadId: number) {
  const [screen, setScreen] = useState<BrowserScreen | null>(null)

  const bot = useAgent({
    agent: "bot-agent",
    name: `${userId}:${botId}`,
    onMessage: (event: MessageEvent) => {
      try {
        const message = ServerMessage.safeParse(JSON.parse(String(event.data)))

        if (
          message.success &&
          message.data.type === "screen" &&
          message.data.threadId === threadId
        ) {
          const { type: _type, ...next } = message.data

          setScreen(next.frame === null ? null : next)
        }
      } catch {
        // Not JSON: an agents SDK frame this hook does not read.
      }
    },
    onOpen: () => {
      void bot.call<BrowserScreen | null>("screen", [{ threadId }]).then(setScreen)
    },
  })

  return screen
}
