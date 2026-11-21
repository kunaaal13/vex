import { useQueryClient } from "@tanstack/react-query"
import type { ThreadSummary } from "@vex/core/chat/schema"
import type { ChatEnvironment, ChatProject } from "@vex/core/projects/schema"
import { useCallback } from "react"

import { useBotAccount } from "@/shared/api/bot-connection"
import { botLiveKeys } from "@/shared/api/bot-realtime"
import type { BotThreads } from "@/shared/api/bot-threads"
import { hubKeys } from "@/shared/api/hub-keys"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"

/** What a pick changes: one chat's project and where in it the chat works. */
interface ProjectPick {
  threadId: number
  projectId: number | null
  environment: ChatEnvironment
}

/** The chat's project as the list shows it before the server fills in a worktree's names. */
function pickedProject(pick: ProjectPick): ChatProject | null {
  if (pick.projectId === null) return null

  return {
    projectId: pick.projectId,
    environment: pick.environment,
    worktreePath: null,
    branch: null,
  }
}

/**
 * One chat's project with a setter that shows the pick at once; a refused save (the chat already
 * started, the project went away) puts the old one back. A saved pick puts the bot on the
 * project's team, so the projects are read again.
 */
export function useChatProject(botId: number, thread: ThreadSummary, chats: BotThreads) {
  const { userId } = useBotAccount()
  const queryClient = useQueryClient()

  const update = useActionMutation({
    mutationFn: (pick: ProjectPick) => chats.setProject(pick),
    scope: { id: `chat-placement:${userId}:${botId}:${thread.id}` },
    optimistic: {
      queryKey: botLiveKeys.threads(userId, botId),
      update: (threads: ThreadSummary[] | undefined, pick: ProjectPick) =>
        threads?.map((item) =>
          item.id === pick.threadId ? { ...item, project: pickedProject(pick) } : item,
        ),
    },
    errorMessage: "Could not change the chat's project",
    onSuccess: (_saved, pick) => {
      if (pick.projectId === null) return

      void queryClient.invalidateQueries({ queryKey: hubKeys.resource(userId, "projects") })
    },
  })

  const { mutate } = update

  const set = useCallback(
    (projectId: number | null, environment: ChatEnvironment = "checkout") =>
      mutate({ threadId: thread.id, projectId, environment }),
    [mutate, thread.id],
  )

  return { project: thread.project, set, pending: update.isPending }
}
