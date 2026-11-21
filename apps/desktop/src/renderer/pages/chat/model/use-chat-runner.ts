import type { ThreadSummary } from "@vex/core/chat/schema"
import type { ChatRunner } from "@vex/core/projects/schema"
import { useCallback } from "react"

import { useBotAccount } from "@/shared/api/bot-connection"
import { botLiveKeys } from "@/shared/api/bot-realtime"
import type { BotThreads } from "@/shared/api/bot-threads"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"

/** What a pick changes: where one chat runs, and whether its project goes (not on that runner). */
interface RunnerPick {
  threadId: number
  runner: ChatRunner | null
  dropProject: boolean
}

/** The chat as the list shows it once the pick lands. */
function picked(thread: ThreadSummary, pick: RunnerPick): ThreadSummary {
  return { ...thread, runner: pick.runner, project: pick.dropProject ? null : thread.project }
}

/**
 * Where one chat runs, with a setter that shows the pick at once; a refused save (the chat already
 * started, the computer went away) puts the old one back.
 */
export function useChatRunner(botId: number, thread: ThreadSummary, chats: BotThreads) {
  const { userId } = useBotAccount()

  const update = useActionMutation({
    mutationFn: (pick: RunnerPick) =>
      chats.setRunner({ threadId: pick.threadId, runner: pick.runner }),
    scope: { id: `chat-placement:${userId}:${botId}:${thread.id}` },
    optimistic: {
      queryKey: botLiveKeys.threads(userId, botId),
      update: (threads: ThreadSummary[] | undefined, pick: RunnerPick) =>
        threads?.map((item) => (item.id === pick.threadId ? picked(item, pick) : item)),
    },
    errorMessage: "Could not change where the chat runs",
  })

  const { mutate } = update

  const set = useCallback(
    (runner: ChatRunner | null, dropProject: boolean) =>
      mutate({ threadId: thread.id, runner, dropProject }),
    [mutate, thread.id],
  )

  return { set, pending: update.isPending }
}
