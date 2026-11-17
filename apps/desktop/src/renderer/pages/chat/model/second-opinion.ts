import type { SecondOpinion, StartSecondOpinionInput } from "@vex/core/chat/second-opinion-schema"
import { useRef, useState } from "react"

import { useBotStream } from "@/shared/hooks/use-bot-stream"

/** What the chat page needs to start one, without the chat it starts in. */
export type SecondOpinionRequest = Omit<StartSecondOpinionInput, "threadId">

/**
 * One chat's second opinion, live: loaded when the socket opens, then kept by its `opinion`
 * broadcasts. Start, Continue and Close reject on failure, for the caller's toast.
 */
export function useSecondOpinion(botId: number, threadId: number) {
  const [opinion, setOpinion] = useState<SecondOpinion | null>(null)
  // A broadcast that lands while the load is in flight is newer than the load's answer.
  const revision = useRef(0)

  const bot = useBotStream(botId, {
    onMessage: (message) => {
      if (message.type !== "opinion" || message.threadId !== threadId) return

      revision.current += 1
      setOpinion(message.opinion)
    },
    onOpen: () => {
      void load()
    },
  })

  async function load() {
    const before = revision.current
    const current = await bot
      .call<SecondOpinion | null>("secondOpinionState", [{ threadId }])
      .catch(() => null)

    if (revision.current === before) setOpinion(current)
  }

  return {
    opinion,
    start: async (request: SecondOpinionRequest) => {
      const input: StartSecondOpinionInput = { ...request, threadId }

      // The `opinion` broadcast that follows shows it.
      await bot.call<SecondOpinion>("startSecondOpinion", [input])
    },
    continueRound: async () => {
      await bot.call("continueSecondOpinion", [{ threadId }])
    },
    close: async () => {
      await bot.call("closeSecondOpinion", [{ threadId }])
    },
  }
}
