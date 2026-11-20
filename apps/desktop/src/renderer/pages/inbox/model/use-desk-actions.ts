import { useNavigate } from "@tanstack/react-router"
import type { DeskAction, DeskCard, UpdateDeskCardInput } from "@vex/core/desk/schema"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"

/** A card as the Desk shows it once `change` lands: acted, dismissed or snoozed cards leave. */
function applyDeskChange(
  cards: DeskCard[] | undefined,
  cardId: string,
  change: Pick<DeskCard, "status" | "snoozeUntil">,
): DeskCard[] | undefined {
  return cards?.map((card) => (card.id === cardId ? { ...card, ...change } : card))
}

/**
 * Act on, dismiss and snooze Desk cards. Each card leaves the list at once and comes back if the
 * write fails. Acting toasts where the work started, with a way to open that chat.
 */
export function useDeskActions() {
  const { userId, actions } = useHubActions()
  const navigate = useNavigate()
  const queryKey = hubQueries.desk(userId).queryKey

  const act = useActionMutation({
    mutationFn: ({ card, action }: { card: DeskCard; action: DeskAction }) =>
      actions.actOnDeskCard({ cardId: card.id, actionId: action.id }),
    optimistic: {
      queryKey,
      update: (cards: DeskCard[] | undefined, { card }) =>
        applyDeskChange(cards, card.id, { status: "acted", snoozeUntil: null }),
    },
    loadingMessage: "Starting…",
    successMessage: (result, { action }) => {
      const started = result.turnId !== null

      if (action.decision) return started ? "Choice saved" : "Choice saved. Follow-up queued."

      return started ? `${action.label}: started` : `${action.label}: queued`
    },
    successAction: (result) => ({
      label: "Open chat",
      onClick: () =>
        void navigate({
          to: "/bots/$botId",
          params: { botId: result.botId },
          search: { thread: result.threadId },
        }),
    }),
    errorMessage: "Could not start this action",
  })

  const update = useActionMutation({
    mutationFn: actions.updateDeskCard,
    optimistic: {
      queryKey,
      update: (cards: DeskCard[] | undefined, input: UpdateDeskCardInput) =>
        applyDeskChange(
          cards,
          input.cardId,
          input.type === "dismiss"
            ? { status: "dismissed", snoozeUntil: null }
            : { status: "snoozed", snoozeUntil: input.until },
        ),
    },
    errorMessage: "Could not update this card",
  })

  return { act, update }
}
