import { useNavigate } from "@tanstack/react-router"
import { canRevertFrom, type ChangesView } from "@vex/core/chat/changes"
import type { ChatMessage } from "@vex/core/chat/messages"
import { errorMessage } from "@vex/core/utils/errors"
import { type RefObject, useCallback, useState } from "react"

import type { BotThread } from "@/entities/thread"
import type { BotThreads } from "@/entities/thread"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useLatest } from "@/shared/hooks/use-latest"
import { saveDraft } from "@/shared/lib/drafts"
import { toast } from "@/shared/ui/toast"

import { createChatDrafts } from "../model/chat-branching"
import { droppedFrom, revertBeforeRewind, type Rewind } from "../model/chat-rewind"

/** What branching and editing a chat read from it. */
interface ChatRewindInput {
  userId: string
  botId: number
  threadId: number
  chats: BotThreads
  /** The messages shown, newest last; read when an edit runs, not when it was set up. */
  messages: RefObject<readonly ChatMessage[]>
  hasEarlier: boolean
  changes: readonly ChangesView[]
  revertFiles: BotThread["revertFiles"]
  undoRevertFiles: BotThread["undoRevertFiles"]
}

/**
 * Branching a chat at a turn and editing the latest message in a branch. When the turns left
 * behind changed files that can be put back, the rewind waits on `pending` for the person to
 * choose: `keep` the files, `revert` them first, or `cancel`. `editHere` and `branchHere` keep
 * their identity for the memoized timeline.
 */
export function useChatRewind(input: ChatRewindInput) {
  const { userId, botId, threadId, chats, messages, hasEarlier, changes } = input
  const { revertFiles, undoRevertFiles } = input
  const navigate = useNavigate()

  // A branch or an edit waiting on "Revert files too?".
  const [pending, setPending] = useState<Rewind | null>(null)
  const changeSets = useLatest(changes)

  const openThread = (id: number) =>
    navigate({ to: "/bots/$botId", params: { botId }, search: { thread: id } })

  const branchChat = useActionMutation({
    mutationFn: (turnId: number) => chats.branch(threadId, turnId),
    onSuccess: (branch) => openThread(branch.id),
    successMessage: "Branched into a new chat",
    errorMessage: "Could not branch this chat",
  })

  const chatDrafts = createChatDrafts({
    create: chats.create,
    branch: (throughTurnId) => chats.branch(threadId, throughTurnId),
    saveDraft: (destinationId, text) => saveDraft(userId, `bot:${botId}:${destinationId}`, text),
  })
  const editInBranch = useActionMutation({
    mutationFn: (message: ChatMessage) =>
      chatDrafts.edit(message, messages.current[0]?.turnId, hasEarlier),
    onSuccess: (branch) => {
      void openThread(branch.id)
    },
    successMessage: "Edit your message in this branch, then send it",
    errorMessage: "Could not branch to edit this message",
  })

  const editTurn = editInBranch.mutate
  const branchTurn = branchChat.mutate

  const rewindNow = useCallback(
    (next: Rewind) => {
      if (next.kind === "edit") editTurn(next.message)
      else branchTurn(next.turnId)
    },
    [editTurn, branchTurn],
  )

  // A plain toast, not a mutation: Undo still works once the page has moved to the branch.
  const undoRevert = useCallback(() => {
    toast.promise(undoRevertFiles(), {
      loading: "Putting the files back…",
      success: "Files put back as they were",
      error: (cause: unknown) => ({
        message: "Could not undo the revert",
        description: errorMessage(cause, "Try again."),
      }),
    })
  }, [undoRevertFiles])

  // The folder comes back first; a failed revert leaves the chat where it is.
  const revertThenRewind = useActionMutation({
    mutationFn: (next: Rewind) =>
      revertBeforeRewind(next, {
        revertFiles: async (fromTurnId) => {
          await revertFiles(fromTurnId)
        },
        rewind: rewindNow,
      }),
    loadingMessage: "Reverting files…",
    successMessage: "Files reverted",
    successAction: () => ({ label: "Undo", onClick: undoRevert }),
    successDuration: 15_000,
    errorMessage: "Could not revert the files",
  })

  // Ask about the files only when a dropped turn changed some that can be put back.
  const rewindOrAsk = useCallback(
    (next: Rewind) => {
      const revertable = canRevertFrom(changeSets.current, droppedFrom(next))

      if (revertable) setPending(next)
      else rewindNow(next)
    },
    [changeSets, rewindNow],
  )

  const editHere = useCallback(
    (message: ChatMessage) => rewindOrAsk({ kind: "edit", message }),
    [rewindOrAsk],
  )
  const branchHere = useCallback(
    (turnId: number) => rewindOrAsk({ kind: "branch", turnId }),
    [rewindOrAsk],
  )

  return {
    editHere,
    branchHere,
    /** Drafts moved into another chat (a fresh one, or a branch). */
    chatDrafts,
    pending,
    keep: (next: Rewind) => {
      setPending(null)
      rewindNow(next)
    },
    revert: (next: Rewind) => {
      setPending(null)
      revertThenRewind.mutate(next)
    },
    cancel: () => setPending(null),
  }
}
