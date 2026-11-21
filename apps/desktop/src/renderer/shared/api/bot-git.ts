import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { GitAction, GitResult } from "@vex/core/projects/schema"
import { useCallback, useMemo } from "react"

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

  const queryKey = useMemo(
    () => botLiveKeys.git(userId, botId, threadId),
    [userId, botId, threadId],
  )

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

      // An older status request may still be in flight, even for a same-branch mutation.
      if (action.kind !== "status") {
        await client.cancelQueries({ queryKey, exact: true })
      }

      client.setQueryData(queryKey, result)

      return result
    },
    [commands, client, queryKey, threadId],
  )

  const draftMessage = useCallback(
    () => commands.call<string>("draftCommitMessage", [{ threadId }]),
    [commands, threadId],
  )

  return { status, run, draftMessage }
}
