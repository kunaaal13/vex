import { errorMessage } from "@vex/core/shared/errors"

import { useBotThreads } from "@/shared/api/bot-threads"
import { useAlert } from "@/shared/ui/alert"
import { toast } from "@/shared/ui/toast"

/** What renaming or deleting a chat needs to know about it. */
export interface ChatRef {
  threadId: number
  title: string
  /** The chat works in its own worktree of a project. */
  worktree: boolean
  branch: string | null
}

/**
 * Renaming and deleting one of a bot's chats, with the prompts they ask: a name, a confirm, and
 * for a worktree chat whether its folder (and its branch, when merged) goes too.
 */
export function useChatActions(botId: number) {
  const chats = useBotThreads(botId)
  const alert = useAlert()

  async function rename(chat: ChatRef) {
    const title = await alert.prompt({
      title: "Rename chat",
      label: "Name",
      defaultValue: chat.title,
      confirmLabel: "Rename",
    })

    if (title) await chats.rename(chat.threadId, title)
  }

  async function remove(chat: ChatRef) {
    const confirmed = await alert.confirm({
      title: `Delete “${chat.title}”?`,
      description: "Its messages and history go too.",
      destructive: true,
      confirmLabel: "Delete chat",
    })

    if (!confirmed) return

    await chats.archive(chat.threadId)

    if (!chat.worktree) return

    const removeTree = await alert.confirm({
      title: "Remove its worktree too?",
      description: `The chat's folder in the project goes. Its branch${chat.branch ? `, ${chat.branch},` : ""} is deleted too if it was merged; otherwise it stays.`,
      confirmLabel: "Remove worktree",
      cancelLabel: "Keep it",
    })

    if (!removeTree) return

    toast.promise(chats.removeWorktree(chat.threadId), {
      loading: "Removing the worktree…",
      success: (removed) =>
        removed.branchDeleted
          ? "Worktree and branch removed"
          : "Worktree removed; its branch stays (not merged)",
      error: (cause: unknown) => ({
        message: "Could not remove the worktree",
        description: errorMessage(cause, "Try again."),
      }),
    })
  }

  return { rename, remove }
}
