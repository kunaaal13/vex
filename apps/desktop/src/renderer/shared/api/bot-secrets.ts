import type {
  ProvideSecretInput,
  ReplaceSecretInput,
  SecretSummary,
} from "@kriyabot/protocol/secrets"
import { useMemo } from "react"

import { useBotCommands } from "@/shared/hooks/use-bot-commands"

/** A bot's secret writes: the values go straight to its BotAgent over the socket, never the chat. */
export interface BotSecretActions {
  /** Answers a `request_secret` card with the value. */
  provide: (input: ProvideSecretInput) => Promise<SecretSummary>
  /** A new value for a stored secret; its origin and placement stay. */
  replace: (input: ReplaceSecretInput) => Promise<SecretSummary>
  remove: (name: string) => Promise<void>
}

/** The secret calls of one bot. */
export function useBotSecretActions(botId: number): BotSecretActions {
  const bot = useBotCommands(botId)

  return useMemo(
    () => ({
      provide: (input) => bot.call<SecretSummary>("provideSecret", [input]),
      replace: (input) => bot.call<SecretSummary>("replaceSecret", [input]),
      remove: (name) => bot.call<void>("deleteSecret", [{ name }]),
    }),
    [bot],
  )
}
