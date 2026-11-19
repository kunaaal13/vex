import type { AttachmentRef } from "@vex/core/attachments/schema"
import { describeFailure } from "@vex/core/shared/failure"
import { useCallback, useRef, useState } from "react"

import { readDraft, saveDraft } from "@/shared/lib/drafts"

import { useAbortable } from "./use-abortable"
import { useOnChange } from "./use-on-change"
import { useRetireOnChange } from "./use-retire-on-change"

/**
 * Delivers one message; resolving means the server accepted it, rejecting means it did not.
 * Retries pass the same `clientId`, the server's deduplication key.
 */
export type SendMessage = (
  text: string,
  attachments: readonly AttachmentRef[],
  clientId: string,
) => Promise<void>

interface Attempt {
  fingerprint: string
  clientId: string
}

/**
 * Keeps text until acceptance, without clearing edits made while a send is in flight. The hook
 * owns send failures: `submit` resolves false and `error` says why. Switching `userId` or `key`
 * loads that conversation's draft and retires a send in flight for the previous one.
 */
export function useMessageDraft(userId: string, key: string, send: SendMessage) {
  const [draft, setText] = useState(() => readDraft(userId, key))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const revision = useRef(0)
  const attempt = useRef<Attempt | null>(null)

  const flights = useAbortable()

  const inFlight = useRef<AbortSignal | null>(null)

  const scope = JSON.stringify([userId, key])

  useOnChange(scope, () => {
    setText(readDraft(userId, key))
    setPending(false)
    setError(null)
  })

  // Refs follow the committed conversation; a send for the previous one can no longer apply.
  useRetireOnChange(scope, () => {
    flights.abort()
    inFlight.current = null
    attempt.current = null
    revision.current += 1
  })

  const setDraft = useCallback(
    (text: string) => {
      revision.current += 1
      setText(text)
      saveDraft(userId, key, text)
    },
    [userId, key],
  )

  async function submit(refs: readonly AttachmentRef[]): Promise<boolean> {
    const text = draft.trim()

    if (inFlight.current || (!text && refs.length === 0)) return false

    const fingerprint = JSON.stringify([scope, text, refs])
    const submittedRevision = revision.current

    if (attempt.current?.fingerprint !== fingerprint) {
      attempt.current = { fingerprint, clientId: crypto.randomUUID() }
    }

    // Nothing can leave the device offline, so say so now instead of waiting on a socket.
    if (!navigator.onLine) {
      setError("You're offline. Your message is saved here; send it when you're back.")

      return false
    }

    const { clientId } = attempt.current
    const signal = flights.restart()

    inFlight.current = signal
    setPending(true)
    setError(null)

    try {
      await send(text, refs, clientId)
    } catch (cause) {
      if (!signal.aborted) {
        setError(describeFailure(cause, "Could not send this message. Try again.").message)
      }

      return false
    } finally {
      if (inFlight.current === signal) {
        inFlight.current = null

        if (!signal.aborted) setPending(false)
      }
    }

    if (signal.aborted) return false

    attempt.current = null

    if (revision.current === submittedRevision) setDraft("")

    return true
  }

  return { draft, setDraft, pending, error, submit }
}
