import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"

import { type SecondOpinionRequest, useSecondOpinion } from "../model/second-opinion"

/**
 * A chat's second opinion as the page runs it: the live opinion, the question waiting in the
 * dialog (`asking`, null while it is closed), the bots that can be the guest, and start, continue
 * and close, each with its own failure toast. A started opinion clears the composer (`onStarted`).
 */
export function useGuestOpinion({
  userId,
  botId,
  threadId,
  onStarted,
}: {
  userId: string
  botId: number
  threadId: number
  onStarted: () => void
}) {
  const secondOpinion = useSecondOpinion(botId, threadId)
  const roster = useQuery(hubQueries.bots(userId))

  // The composer's text when "Second opinion" was picked; null keeps the dialog closed.
  const [asking, setAsking] = useState<string | null>(null)
  const guests = (roster.data ?? []).filter((candidate) => candidate.kind === "bot")

  const start = useActionMutation({
    mutationFn: secondOpinion.start,
    onSuccess: onStarted,
    errorMessage: "Could not start the second opinion",
  })

  const continueRound = useActionMutation({
    mutationFn: secondOpinion.continueRound,
    errorMessage: "Could not continue the second opinion",
  })

  const close = useActionMutation({
    mutationFn: secondOpinion.close,
    errorMessage: "Could not close the second opinion",
  })

  return {
    opinion: secondOpinion.opinion,
    asking,
    guests,
    ask: setAsking,
    cancel: () => setAsking(null),
    start: (request: SecondOpinionRequest) => {
      setAsking(null)
      start.mutate(request)
    },
    continueRound: () => continueRound.mutate(),
    close: () => close.mutate(),
  }
}
