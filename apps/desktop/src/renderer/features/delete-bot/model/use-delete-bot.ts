import { useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"

/**
 * Deleting a bot, from the sidebar or its settings: one confirmation, then the delete, then home.
 * `isPending` holds while it runs.
 */
export function useDeleteBot() {
  const { actions, forgetBot } = useHubActions()
  const alert = useAlert()
  const navigate = useNavigate()

  const deletion = useActionMutation({
    mutationFn: actions.deleteBot,
    // Leave the bot's pages before its caches go, so they never render "not found".
    onSuccess: async (_, botId) => {
      await navigate({ to: "/" })
      void forgetBot(botId)
    },
    loadingMessage: "Deleting bot…",
    successMessage: "Bot deleted",
    errorMessage: "Could not delete bot",
  })

  async function confirmDelete(bot: Pick<Bot, "id" | "name">) {
    const remove = await alert.confirm({
      title: `Delete ${bot.name}?`,
      description: "Its chats, memory, routines and settings go too. This can't be undone.",
      destructive: true,
      confirmLabel: "Delete bot",
    })

    if (!remove) return

    deletion.mutate(bot.id)
  }

  return { confirmDelete, isPending: deletion.isPending }
}
