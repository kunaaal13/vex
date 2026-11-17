import type { ThreadSummary } from "@vex/core/chat/schema"
import type { ApprovalMode } from "@vex/core/rules/schema"
import { useCallback } from "react"

import { useBotAccount } from "@/shared/api/bot-connection"
import { botLiveKeys } from "@/shared/api/bot-realtime"
import type { BotThreads } from "@/shared/api/bot-threads"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"

import { nextApprovalMode } from "./approval-modes"

/** What the mode save changes: one chat's mode. */
interface ModeUpdate {
  threadId: number
  mode: ApprovalMode
}

/**
 * One chat's approval mode with a setter that shows the pick at once (a failed save puts the old
 * mode back) and `cycle` for the approval shortcut.
 */
export function useApprovalMode(botId: number, thread: ThreadSummary, chats: BotThreads) {
  const { userId } = useBotAccount()

  const update = useActionMutation({
    mutationFn: ({ threadId, mode }: ModeUpdate) => chats.setApprovalMode(threadId, mode),
    scope: { id: `approval-mode-${botId}-${thread.id}` },
    optimistic: {
      queryKey: botLiveKeys.threads(userId, botId),
      update: (threads: ThreadSummary[] | undefined, { threadId, mode }) =>
        threads?.map((item) => (item.id === threadId ? { ...item, approvalMode: mode } : item)),
    },
    errorMessage: "Could not change the approval mode",
  })

  const mode = thread.approvalMode
  const { mutate } = update

  const set = useCallback(
    (next: ApprovalMode) => mutate({ threadId: thread.id, mode: next }),
    [mutate, thread.id],
  )

  const cycle = useCallback(() => set(nextApprovalMode(mode)), [set, mode])

  return { mode, set, cycle }
}
