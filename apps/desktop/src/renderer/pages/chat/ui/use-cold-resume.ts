import type { AttachmentRef } from "@vex/core/attachments/schema"
import { asksBeforeResuming } from "@vex/core/chat/cold-cache"
import type { TurnTime } from "@vex/core/chat/turn-times"
import { useCallback, useRef, useState } from "react"

import type { SendMessage } from "@/shared/hooks/use-message-draft"

/** The chat's size and how long it sat idle, when sending now asks first. */
export interface ColdAsk {
  contextTokens: number
  idleMs: number
}

/**
 * The chat's size and how long it sat idle when sending now should ask first
 * (`asksBeforeResuming`), else null.
 */
function coldResumeOf(
  context: { used: number } | null,
  turnTimes: readonly TurnTime[],
  busy: boolean,
  now: number,
): ColdAsk | null {
  const contextTokens = context?.used ?? null
  const lastTurnEndedAt = busy ? null : (turnTimes.at(-1)?.endedAt ?? null)

  if (contextTokens === null || lastTurnEndedAt === null) return null

  if (!asksBeforeResuming({ contextTokens, lastTurnEndedAt, now })) return null

  return { contextTokens, idleMs: now - lastTurnEndedAt }
}

/** How the thread sends a message: text, files, a client id and whether to compact first. */
type ThreadSend = (
  text: string,
  attachments?: readonly AttachmentRef[],
  clientId?: string,
  compact?: boolean,
) => Promise<void>

/**
 * Sending into a long, idle chat asks first: Resume, Compact first or Start fresh. `sendDraft` is
 * the composer's send, which compacts for the one send "Compact first" starts.
 */
export function useColdResume(send: ThreadSend) {
  // Set by "Compact first" for the one send it starts.
  const compactNext = useRef(false)
  // Sending into a long, idle chat waits here for Resume, Compact first or Start fresh.
  const [ask, setAsk] = useState<ColdAsk | null>(null)

  const sendDraft = useCallback<SendMessage>(
    (text, attachments, clientId) => {
      const compact = compactNext.current

      compactNext.current = false

      return send(text, attachments, clientId, compact)
    },
    [send],
  )

  return {
    ask,
    sendDraft,
    /** Holds the send to ask first when the chat is long and idle; true when it asked. */
    asks: (context: { used: number } | null, turnTimes: readonly TurnTime[], busy: boolean) => {
      const cold = coldResumeOf(context, turnTimes, busy, Date.now())

      if (cold) setAsk(cold)

      return cold !== null
    },
    resume: (submit: () => Promise<unknown>) => {
      setAsk(null)
      void submit()
    },
    compactFirst: async (submit: () => Promise<unknown>) => {
      setAsk(null)
      compactNext.current = true

      try {
        await submit()
      } finally {
        compactNext.current = false
      }
    },
    dismiss: () => setAsk(null),
  }
}

/** The cold-resume question and its answers, as `useColdResume` returns them. */
export type ColdResume = ReturnType<typeof useColdResume>
