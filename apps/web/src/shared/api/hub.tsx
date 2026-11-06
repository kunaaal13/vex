import type {
  ApiKeySummary,
  Bot,
  CreateBotInput,
  ModelInfo,
  SetApiKeyInput,
  UpdateBotInput,
} from "@kriyabot/protocol/hub-socket"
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
  state: { bots: Bot[] | null; apiKeys: ApiKeySummary[] | null; error: string | null }
  actions: {
    createBot: (input: CreateBotInput) => Promise<Bot>
    updateBot: (input: UpdateBotInput) => Promise<void>
    deleteBot: (botId: number) => Promise<void>
    setApiKey: (input: SetApiKeyInput) => Promise<void>
    removeApiKey: (provider: ApiKeySummary["provider"]) => Promise<void>
    listModels: (engineId: string) => Promise<ModelInfo[]>
  }
}

const HubContext = createContext<HubContextValue | null>(null)

/** One UserHub connection shared by the whole signed-in app. */
export function HubProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [bots, setBots] = useState<Bot[] | null>(null)
  const [apiKeys, setApiKeys] = useState<ApiKeySummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const hub = useAgent({ agent: "user-hub", name: userId })

  const refresh = useCallback(async () => {
    try {
      const [nextBots, nextKeys] = await Promise.all([
        hub.call<Bot[]>("listBots"),
        hub.call<ApiKeySummary[]>("listApiKeys"),
      ])

      setBots(nextBots)
      setApiKeys(nextKeys)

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

  const updateBot = useCallback(
    async (input: UpdateBotInput) => {
      await hub.call("updateBot", [input])

      await refresh()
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

  const setApiKey = useCallback(
    async (input: SetApiKeyInput) => {
      await hub.call("setApiKey", [input])

      await refresh()
    },
    [hub, refresh],
  )

  const removeApiKey = useCallback(
    async (provider: ApiKeySummary["provider"]) => {
      await hub.call("removeApiKey", [{ provider }])

      await refresh()
    },
    [hub, refresh],
  )

  const listModels = useCallback(
    (engineId: string) => hub.call<ModelInfo[]>("listModels", [{ engineId }]),
    [hub],
  )

  const value = useMemo<HubContextValue>(
    () => ({
      state: { bots, apiKeys, error },
      actions: { createBot, updateBot, deleteBot, setApiKey, removeApiKey, listModels },
    }),
    [bots, apiKeys, error, createBot, updateBot, deleteBot, setApiKey, removeApiKey, listModels],
  )

  return <HubContext value={value}>{children}</HubContext>
}

export function useHub(): HubContextValue {
  const value = use(HubContext)

  if (!value) throw new Error("useHub needs a HubProvider above it")

  return value
}
