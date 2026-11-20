import { isUndefined } from "@vex/core/shared/guards"

import { type SendMessage, useMessageDraft } from "@/shared/hooks/use-message-draft"
import { useRetireOnChange } from "@/shared/hooks/use-retire-on-change"

import { type Attachments, useAttachments } from "./use-attachments"

/** A composer's text, files and send state, for one conversation. */
export interface Composer {
  files: Attachments
  draft: string
  setDraft: (text: string) => void
  /** A send is waiting for the server. */
  pending: boolean
  /** Why the last send failed, in plain words. */
  error: string | null
  /** Text or uploaded files to send, all files uploaded and no send pending. */
  canSend: boolean
  /** Sends the draft with the uploaded files; on acceptance clears only what was sent. */
  submit: () => Promise<boolean>
}

/**
 * Message text plus attachments for one conversation (`key`, scoped to `userId`). Files added
 * while a send is in flight stay in the composer after it lands.
 */
export function useComposer({
  userId,
  key,
  send,
  accept,
}: {
  userId: string
  key: string
  send: SendMessage
  /** Types this conversation's model can read; see `useAttachments`. */
  accept?: string
}): Composer {
  const files = useAttachments(isUndefined(accept) ? {} : { accept })
  const { draft, setDraft, pending, error, submit: sendDraft } = useMessageDraft(userId, key, send)
  const filesReady = files.error === null && files.items.every((item) => item.status === "done")

  // Files belong to the conversation they were attached in: leaving it aborts their uploads and
  // frees their previews, so no send can carry them into another chat.
  useRetireOnChange(key, () => files.clear())

  async function submit() {
    if (!filesReady) return false

    const sent = files.items.flatMap((item) => (item.ref ? [item.key] : []))
    const accepted = await sendDraft(files.refs)

    if (accepted) files.clear(sent)

    return accepted
  }

  const canSend = (draft.trim().length > 0 || files.refs.length > 0) && filesReady && !pending

  return { files, draft, setDraft, pending, error, canSend, submit }
}
