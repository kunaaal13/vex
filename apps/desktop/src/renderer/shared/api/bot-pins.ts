import { useQuery } from "@tanstack/react-query"
import type { PinnedMessage } from "@vex/core/protocol/bot-socket"
import { useMemo } from "react"

import { useBotCommands } from "@/shared/hooks/use-bot-commands"

import { useBotAccount } from "./bot-connection"
import { botLiveKeys } from "./bot-realtime"

/** A bot's pinned messages across its chats, kept fresh by its socket, and the pin calls. */
export interface BotPins {
  /** Newest pin first; empty until loaded. */
  pins: readonly PinnedMessage[]
  /** The seqs of pinned messages, to mark them in the chat. */
  pinned: ReadonlySet<number>
  pin: (seq: number) => Promise<void>
  unpin: (seq: number) => Promise<void>
}

const NO_PINS: readonly PinnedMessage[] = []

/** One bot's pins. Every open tab gets the new list when anyone pins or unpins. */
export function useBotPins(botId: number): BotPins {
  const { userId } = useBotAccount()
  const commands = useBotCommands(botId)

  const list = useQuery({
    queryKey: botLiveKeys.pins(userId, botId),
    queryFn: () => commands.query<PinnedMessage[]>("pins"),
    staleTime: Infinity,
  })

  const pins = list.data ?? NO_PINS

  return useMemo(
    () => ({
      pins,
      pinned: new Set(pins.map((pin) => pin.seq)),
      pin: async (seq) => {
        await commands.call("pinMessage", [{ seq }])
      },
      unpin: async (seq) => {
        await commands.call("unpinMessage", [{ seq }])
      },
    }),
    [pins, commands],
  )
}
