import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"

import { actionTitle, applyInboxChange, type InboxChange } from "./inbox-actions"

/** How long the Undo toast after pin, snooze or done stays up. */
const UNDO_MS = 5000

/**
 * Pin, snooze and done for inbox rows. The row changes at once (done and snoozed rows leave the
 * list) and comes back if the write fails; the toast's Undo restores the chat's previous state.
 * Mount once per page: rows unmount when they leave the list, but their Undo must still work.
 */
export function useInboxActions() {
  const { userId, actions } = useHubActions()

  const restore = useActionMutation({
    mutationFn: actions.restoreInboxThread,
    loadingMessage: "Restoring inbox…",
    successMessage: "Inbox restored",
    errorMessage: "Could not undo",
  })

  const update = useActionMutation({
    mutationFn: ({ entry, action }: InboxChange) =>
      actions.updateInboxThread({ botId: entry.botId, threadId: entry.threadId, action }),
    optimistic: { queryKey: hubQueries.inbox(userId).queryKey, update: applyInboxChange },
    loadingMessage: "Updating inbox…",
    successMessage: (_previous, { action }) => actionTitle(action),
    successDescription: (_previous, { entry }) => entry.threadTitle,
    successAction: (previous, { entry }) => ({
      label: "Undo",
      onClick: () =>
        restore.mutate({ botId: entry.botId, threadId: entry.threadId, state: previous }),
    }),
    successDuration: UNDO_MS,
    errorMessage: "Could not update inbox",
  })

  return update
}
