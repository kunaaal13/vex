import type { QueryClient } from "@tanstack/react-query"
import type { ServerMessage } from "@vex/core/protocol/bot-socket"

import { botKeys } from "./bot-keys"

/** Shared snapshot identities; token/event replay never goes through this cache. */
export const botLiveKeys = {
  all: (userId: string, botId: number) => [...botKeys.bot(userId, botId), "live"] as const,
  threads: (userId: string, botId: number) =>
    [...botLiveKeys.all(userId, botId), "threads"] as const,
  screen: (userId: string, botId: number, threadId: number) =>
    [...botLiveKeys.all(userId, botId), "screen", threadId] as const,
  commands: (userId: string, botId: number) =>
    [...botLiveKeys.all(userId, botId), "commands"] as const,
  pins: (userId: string, botId: number) => [...botLiveKeys.all(userId, botId), "pins"] as const,
  nextPrompt: (userId: string, botId: number, threadId: number, turnId: number) =>
    [...botLiveKeys.all(userId, botId), "next-prompt", threadId, turnId] as const,
  git: (userId: string, botId: number, threadId: number) =>
    [...botLiveKeys.all(userId, botId), "git", threadId] as const,
}

/** Broadcasts replace shared snapshots and cancel reads that could roll them back. */
export function reconcileBotMessage(
  client: QueryClient,
  userId: string,
  botId: number,
  message: ServerMessage,
) {
  if (message.type === "threads") {
    const queryKey = botLiveKeys.threads(userId, botId)

    void client.cancelQueries({ queryKey, exact: true })
    client.setQueryData(queryKey, message.threads)
  }

  if (message.type === "commands") {
    const queryKey = botLiveKeys.commands(userId, botId)
    const { type: _type, ...commands } = message

    void client.cancelQueries({ queryKey, exact: true })
    client.setQueryData(queryKey, commands)
  }

  if (message.type === "pins") {
    const queryKey = botLiveKeys.pins(userId, botId)

    void client.cancelQueries({ queryKey, exact: true })
    client.setQueryData(queryKey, message.pins)
  }

  if (message.type === "screen") {
    const queryKey = botLiveKeys.screen(userId, botId, message.threadId)

    // Unobserved frames are large; do not create entries for every other open thread.
    if (!client.getQueryCache().find({ queryKey, exact: true })) return

    const { type: _type, ...screen } = message

    void client.cancelQueries({ queryKey, exact: true })
    client.setQueryData(queryKey, screen.frame === null ? null : screen)
  }
}

/**
 * A socket (re)opened: snapshots may have missed broadcasts. A reconnect refetches every bot
 * snapshot. A connection's first open refetches only data cached before it existed, and leaves
 * reads already in flight alone: they were queued on this socket and return fresh data.
 */
export function refreshBotSnapshots(
  client: QueryClient,
  userId: string,
  botId: number,
  first: boolean,
) {
  const queryKey = botLiveKeys.all(userId, botId)

  if (!first) {
    void client.invalidateQueries({ queryKey })

    return
  }

  void client.invalidateQueries({
    queryKey,
    predicate: (query) => query.state.status === "success" && query.state.fetchStatus === "idle",
  })
}
