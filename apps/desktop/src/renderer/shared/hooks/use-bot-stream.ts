import { useEffect, useEffectEvent } from "react"

import { useBotAccount } from "@/shared/api/bot-connection"
import type { BotListener } from "@/shared/api/bot-socket-pool"

import { type BotCommands, useBotCommands } from "./use-bot-commands"

/** Observes one bot's validated frames on the shared socket, plus its commands. */
export function useBotStream(botId: number, listener: BotListener = {}): BotCommands {
  const { pool } = useBotAccount()
  const commands = useBotCommands(botId)

  const onOpen = useEffectEvent(() => listener.onOpen?.())
  const onClose = useEffectEvent<NonNullable<BotListener["onClose"]>>((ended) =>
    listener.onClose?.(ended),
  )

  const onMessage = useEffectEvent<NonNullable<BotListener["onMessage"]>>((message) =>
    listener.onMessage?.(message),
  )

  useEffect(() => pool.subscribe(botId, { onOpen, onClose, onMessage }), [pool, botId])

  return commands
}
