import { CommitmentsMessage } from "@kriyabot/protocol/commitments"
import { DeskMessage } from "@kriyabot/protocol/desk"
import { SetupChangedMessage } from "@kriyabot/protocol/hub-socket"
import { InboxMessage } from "@kriyabot/protocol/inbox"
import type { QueryClient } from "@tanstack/react-query"

import { hubKeys } from "./hub-keys"

/** Applies validated snapshots after cancelling older reads so late responses cannot roll them back. */
export function reconcileHubMessage(queryClient: QueryClient, userId: string, data: unknown) {
  const inbox = InboxMessage.safeParse(data)

  if (inbox.success) {
    const queryKey = hubKeys.resource(userId, "inbox")

    void queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData(queryKey, inbox.data.items)

    return
  }

  const commitments = CommitmentsMessage.safeParse(data)

  if (commitments.success) {
    const queryKey = hubKeys.resource(userId, "commitments")

    void queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData(queryKey, commitments.data.items)
    void queryClient.invalidateQueries({ queryKey: hubKeys.resource(userId, "commitmentHistory") })
    void queryClient.invalidateQueries({ queryKey: hubKeys.resource(userId, "commitmentChecks") })

    return
  }

  const desk = DeskMessage.safeParse(data)

  if (desk.success) {
    const queryKey = hubKeys.resource(userId, "desk")

    void queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData(queryKey, desk.data.cards)

    return
  }

  if (SetupChangedMessage.safeParse(data).success) {
    void queryClient.invalidateQueries({ queryKey: hubKeys.account(userId) })
  }
}
