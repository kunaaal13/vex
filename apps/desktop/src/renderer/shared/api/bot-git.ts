import type { GitAction, GitResult } from "@kriyabot/protocol/projects"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"

import { useBotCommands } from "@/shared/hooks/use-bot-commands"

import { useBotAccount } from "./bot-connection"
import { botLiveKeys } from "./bot-realtime"

/**
 * A project chat's git state on its runner and the drawer's git actions. Each action's result
 * carries the state after it, which replaces the cached one.
 */
export function useChatGit(botId: number, threadId: number, enabled: boolean) {
  const { userId } = useBotAccount()
  const commands = useBotCommands(botId)
  const client = useQueryClient()

  const queryKey = botLiveKeys.git(userId, botId, threadId)

  const status = useQuery({
    queryKey,
    queryFn: () => commands.query<GitResult>("chatGit", [{ threadId, action: { kind: "status" } }]),
    enabled,
    retry: false,
    staleTime: 5_000,
  })

  const run = useCallback(
    async (action: GitAction) => {
      const result = await commands.call<GitResult>("chatGit", [{ threadId, action }])

      client.setQueryData(botLiveKeys.git(userId, botId, threadId), result)

      return result
    },
    [commands, client, userId, botId, threadId],
  )

  const draftMessage = useCallback(
    () => commands.call<string>("draftCommitMessage", [{ threadId }]),
    [commands, threadId],
  )

  return { status, run, draftMessage }
}
