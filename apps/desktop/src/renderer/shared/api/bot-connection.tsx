import { useQueryClient } from "@tanstack/react-query"
import { createContext, type ReactNode, use, useEffect, useRef, useState } from "react"

import { reconcileBotMessage, refreshBotSnapshots } from "./bot-realtime"
import {
  type BotSocketPool,
  type BotSocketPoolOptions,
  createBotSocketPool,
} from "./bot-socket-pool"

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
  connect,
}: {
  userId: string
  children: ReactNode
  /** Optional connector for this account's pool; production uses the SDK transport. */
  connect?: BotSocketPoolOptions["connect"]
}) {
  const client = useQueryClient()

  const [value] = useState<BotAccount>(() => ({
    userId,
    pool: createBotSocketPool(userId, {
      ...(connect && { connect }),
      onOpen: (botId, first) => refreshBotSnapshots(client, userId, botId, first),
      onMessage: (botId, message) => reconcileBotMessage(client, userId, botId, message),
    }),
  }))

  const pendingClose = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Close a tick after unmount: StrictMode's effect replay remounts at once and cancels it, so
  // the pool (dead for good once closed) survives the dev double-mount.
  useEffect(() => {
    if (pendingClose.current) clearTimeout(pendingClose.current)

    pendingClose.current = null

    return () => {
      pendingClose.current = setTimeout(() => value.pool.close(), 0)
    }
  }, [value])

  return <BotConnectionsContext value={value}>{children}</BotConnectionsContext>
}

/** The account whose bot sockets this subtree uses; throws outside `BotConnectionProvider`. */
export function useBotAccount(): BotAccount {
  const account = use(BotConnectionsContext)

  if (!account) throw new Error("useBotAccount needs a BotConnectionProvider above it.")

  return account
}
