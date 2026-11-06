import type { Bot, CreateBotInput } from "@kriyabot/protocol/hub-socket"
import { useAgent } from "agents/react"
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react"

/** The bots roster, as every signed-in screen sees it. Only `HubProvider` knows it is a UserHub socket. */
export interface HubContextValue {
  state: { bots: Bot[] | null; error: string | null }
  actions: {
    createBot: (input: CreateBotInput) => Promise<Bot>
    deleteBot: (botId: number) => Promise<void>
  }
}

const HubContext = createContext<HubContextValue | null>(null)

/** One UserHub connection shared by the whole signed-in app. */
export function HubProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [bots, setBots] = useState<Bot[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const hub = useAgent({ agent: "user-hub", name: userId })

  const refresh = useCallback(async () => {
    try {
      setBots(await hub.call<Bot[]>("listBots"))

      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load bots")
    }
  }, [hub])

  useEffect(() => {
    void hub.ready.then(refresh)
  }, [hub, refresh])

  const createBot = useCallback(
    async (input: CreateBotInput) => {
      const bot = await hub.call<Bot>("createBot", [input])

      await refresh()

      return bot
    },
    [hub, refresh],
  )

  const deleteBot = useCallback(
    async (botId: number) => {
      await hub.call("deleteBot", [{ botId }])

      await refresh()
    },
    [hub, refresh],
  )

  const value = useMemo<HubContextValue>(
    () => ({ state: { bots, error }, actions: { createBot, deleteBot } }),
    [bots, error, createBot, deleteBot],
  )

  return <HubContext value={value}>{children}</HubContext>
}

export function useHub(): HubContextValue {
  const value = use(HubContext)

  if (!value) throw new Error("useHub needs a HubProvider above it")

  return value
}
