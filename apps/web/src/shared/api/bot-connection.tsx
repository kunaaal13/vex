import { useQueryClient } from "@tanstack/react-query"
import { createContext, type ReactNode, use, useEffect, useState } from "react"

import { reconcileBotMessage, refreshBotSnapshots } from "./bot-realtime"
import { type BotSocketPool, createBotSocketPool } from "./bot-socket-pool"

/** The signed-in account and its bot sockets. */
export interface BotAccount {
  userId: string
  pool: BotSocketPool
}

/** Transport dependency boundary; consumers subscribe to streams rather than context state. */
export const BotConnectionsContext = createContext<BotAccount | null>(null)

/** Owns this account's lazy bot transports; teardown retires all pending connections. */
export function BotConnectionProvider({
  userId,
  children,
}: {
  userId: string
  children: ReactNode
}) {
  const client = useQueryClient()

  const [value] = useState<BotAccount>(() => ({
    userId,
    pool: createBotSocketPool(userId, {
      onOpen: (botId, first) => refreshBotSnapshots(client, userId, botId, first),
      onMessage: (botId, message) => reconcileBotMessage(client, userId, botId, message),
    }),
  }))

  useEffect(() => () => value.pool.close(), [value])

  return <BotConnectionsContext value={value}>{children}</BotConnectionsContext>
}

/** The account whose bot sockets this subtree uses; throws outside `BotConnectionProvider`. */
export function useBotAccount(): BotAccount {
  const account = use(BotConnectionsContext)

  if (!account) throw new Error("useBotAccount needs a BotConnectionProvider above it.")

  return account
}
