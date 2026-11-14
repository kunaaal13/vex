import { withoutCard } from "@kriyabot/chat/inbox"
import type { AnswerInput } from "@kriyabot/protocol/bot-socket"
import type { InboxEntry } from "@kriyabot/protocol/inbox"

import { useBotAccount } from "@/shared/api/bot-connection"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"

/** One answer from the Inbox: which bot's card, and what the user chose. */
export interface CardAnswer {
  botId: number
  input: AnswerInput
}

/**
 * Answers a waiting card from the Inbox, through the same `answer` call the chat's card makes.
 * The row leaves at once and comes back if the answer fails; the chat's card closes as the
 * bot logs the answer.
 */
export function useCardAnswer() {
  const { userId } = useHubActions()
  const { pool } = useBotAccount()

  return useActionMutation({
    mutationFn: ({ botId, input }: CardAnswer) => pool.call<void>(botId, "answer", [input]),
    optimistic: {
      queryKey: hubQueries.inbox(userId).queryKey,
      update: (items: InboxEntry[] | undefined, { input }: CardAnswer) =>
        items && withoutCard(items, input.cardId),
    },
    errorMessage: "Could not answer this card",
  })
}
